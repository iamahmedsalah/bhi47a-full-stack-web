import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import mongoose, { Types, type Connection } from 'mongoose';
import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '../src/modules/auth/types/authenticated-request';
import { QuizzesService } from '../src/modules/quizzes/quizzes.service';
import { Quiz, QuizSchema } from '../src/modules/quizzes/schemas/quiz.schema';
import {
  QuizAttempt,
  QuizAttemptSchema,
} from '../src/modules/quizzes/schemas/quiz-attempt.schema';
import {
  QuizSubmission,
  QuizSubmissionSchema,
} from '../src/modules/quizzes/schemas/quiz-submission.schema';
import {
  Course,
  CourseSchema,
} from '../src/modules/courses/schemas/course.schema';
import {
  CourseRegistration,
  CourseRegistrationSchema,
} from '../src/modules/registrations/schemas/course-registration.schema';
import {
  StudentProfile,
  StudentProfileSchema,
} from '../src/modules/students/schemas/student-profile.schema';
import { User, UserSchema } from '../src/modules/users/schemas/user.schema';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { QuizQuestionExcelService } from '../src/modules/quizzes/services/quiz-question-excel.service';
import {
  QuestionBankQuestion,
  QuestionBankSchema,
} from '../src/modules/quizzes/schemas/question-bank.schema';
import { QuestionBankService } from '../src/modules/quizzes/services/question-bank.service';
import { QuizImageService } from '../src/modules/quizzes/services/quiz-image.service';
import { createFixtureIndexes } from './fixture-indexes';

describe('Durable quiz finalization', () => {
  let connection: Connection;
  let service: QuizzesService;
  let bank: QuestionBankService;
  let attempts: mongoose.Model<QuizAttempt>;
  let submissions: mongoose.Model<QuizSubmission>;
  const quizId = new Types.ObjectId();
  const courseId = new Types.ObjectId();
  const questionId = 'question-1';
  const correct = [{ questionId, selectedOptionIndex: 1 }];
  const wrong = [{ questionId, selectedOptionIndex: 0 }];

  beforeAll(async () => {
    const uri = new URL(process.env.MONGODB_URI ?? '');
    if (
      uri.protocol !== 'mongodb:' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(uri.hostname) ||
      !/[-_]e2e$/.test(uri.pathname) ||
      uri.username ||
      uri.password ||
      uri.search
    )
      throw new Error('A local E2E MongoDB database is required');

    connection = await mongoose
      .createConnection(uri.href, { autoIndex: false, autoCreate: false })
      .asPromise();
    const quizzes = connection.model(Quiz.name, QuizSchema);
    const bankQuestions = connection.model(
      QuestionBankQuestion.name,
      QuestionBankSchema,
    );
    attempts = connection.model(QuizAttempt.name, QuizAttemptSchema);
    submissions = connection.model(QuizSubmission.name, QuizSubmissionSchema);
    const module = await Test.createTestingModule({
      providers: [
        QuizzesService,
        QuestionBankService,
        {
          provide: getModelToken(QuestionBankQuestion.name),
          useValue: bankQuestions,
        },
        {
          provide: QuizImageService,
          useValue: {
            retain: jest.fn().mockResolvedValue(undefined),
            open: jest.fn((_courseId: string, imageId: string) =>
              Promise.resolve({ contentType: 'image/png', imageId }),
            ),
          },
        },
        { provide: getModelToken(Quiz.name), useValue: quizzes },
        { provide: getModelToken(QuizSubmission.name), useValue: submissions },
        { provide: getModelToken(QuizAttempt.name), useValue: attempts },
        {
          provide: getModelToken(Course.name),
          useValue: connection.model(Course.name, CourseSchema),
        },
        {
          provide: getModelToken(CourseRegistration.name),
          useValue: connection.model(
            CourseRegistration.name,
            CourseRegistrationSchema,
          ),
        },
        {
          provide: getModelToken(StudentProfile.name),
          useValue: connection.model(StudentProfile.name, StudentProfileSchema),
        },
        {
          provide: getModelToken(User.name),
          useValue: connection.model(User.name, UserSchema),
        },
        {
          provide: NotificationsService,
          useValue: {
            sendNotification: jest.fn().mockResolvedValue(undefined),
          },
        },
        { provide: QuizQuestionExcelService, useValue: {} },
      ],
    }).compile();
    service = module.get(QuizzesService);
    bank = module.get(QuestionBankService);
    await Promise.all(
      [quizzes, attempts, submissions, bankQuestions].map((model) =>
        createFixtureIndexes(model),
      ),
    );
    await quizzes.create({
      _id: quizId,
      title: 'Synthetic quiz',
      courseId,
      courseCode: 'TEST1',
      courseName: 'Synthetic course',
      creatorId: new Types.ObjectId(),
      isPublished: true,
      endsAt: new Date(Date.now() + 120_000),
      totalMarks: 1,
      passingMarks: 1,
      questions: [
        {
          id: questionId,
          text: 'Select the second option',
          type: 'mcq',
          options: ['wrong', 'right'],
          correctOptionIndex: 1,
          points: 1,
        },
      ],
    });
  });

  afterAll(async () => {
    if (!connection?.db) return;
    await Promise.all([
      attempts.deleteMany({ quizId }),
      submissions.deleteMany({ quizId }),
      connection.db.collection('quizzes').deleteOne({ _id: quizId }),
    ]);
    await connection.close();
  });

  async function seed(expiryOffset: number) {
    const studentId = new Types.ObjectId();
    const attempt = await attempts.create({
      quizId,
      studentId,
      courseId,
      startedAt: new Date(Date.now() - 60_000),
      expiresAt: new Date(Date.now() + expiryOffset),
      draftAnswers: correct,
    });
    return { attempt, studentId: String(studentId) };
  }

  it('transfers the saved flexible attempt and rejects updates from the previous client', async () => {
    const { attempt, studentId } = await seed(60_000);
    const phone = randomUUID();
    const laptop = randomUUID();
    const quiz = String(quizId);
    const first = await service.startQuizAttempt(
      quiz,
      studentId,
      phone,
      'iPhone Mobile Safari',
    );
    expect(first.startedAt).toEqual(attempt.startedAt);
    expect(first.expiresAt).toEqual(attempt.expiresAt);
    expect(
      (
        await service.saveDraft(quiz, studentId, {
          clientId: phone,
          answers: wrong,
        })
      ).success,
    ).toBe(true);

    const second = await service.startQuizAttempt(
      quiz,
      studentId,
      laptop,
      'Windows Chrome/125',
    );
    expect(second.attemptId).toEqual(first.attemptId);
    expect(second.startedAt).toEqual(first.startedAt);
    expect(second.expiresAt).toEqual(first.expiresAt);
    expect(second.remainingSeconds).toBeLessThanOrEqual(first.remainingSeconds);
    expect(second.previousDevice).toBe('phone');
    expect(second.draftAnswers).toMatchObject(wrong);
    expect(
      await service.getAttemptStatus(quiz, studentId, phone),
    ).toMatchObject({
      state: 'moved',
      activeDevice: 'computer',
      expiresAt: first.expiresAt,
    });
    expect(
      await service.getAttemptStatus(quiz, studentId, laptop),
    ).toMatchObject({ state: 'active' });
    expect(
      await service.getAttemptStatus(
        quiz,
        String(new Types.ObjectId()),
        laptop,
      ),
    ).toMatchObject({ state: 'closed' });
    expect(
      (
        await service.saveDraft(quiz, studentId, {
          clientId: phone,
          answers: correct,
        })
      ).success,
    ).toBe(false);
    expect(
      await service.recordExit(quiz, studentId, {
        clientId: phone,
        answers: correct,
      }),
    ).toEqual({ handled: false });
    await expect(
      service.submitQuiz(quiz, studentId, {
        clientId: phone,
        answers: correct,
      }),
    ).rejects.toMatchObject({
      response: { code: 'QUIZ_ATTEMPT_MOVED' },
    });
    expect((await attempts.findById(attempt._id))?.draftAnswers).toMatchObject(
      wrong,
    );
    const receipt = await service.submitQuiz(quiz, studentId, {
      clientId: laptop,
      answers: correct,
    });
    expect(
      await service.getAttemptStatus(quiz, studentId, laptop),
    ).toMatchObject({ state: 'closed' });
    const saved = await submissions
      .find({ quizId, studentId: new Types.ObjectId(studentId) })
      .lean();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      submittedAt: receipt.submittedAt,
      answers: correct,
    });
  });

  it('persists a V2 draft and bank snapshot, then grades a stable randomized attempt with fractional marks', async () => {
    const isolatedCourseId = new Types.ObjectId();
    const studentId = new Types.ObjectId();
    const courseCode = `QV2-${String(isolatedCourseId)}`.toUpperCase();
    const actor: AuthenticatedUser = {
      _id: String(new Types.ObjectId()),
      name: 'Synthetic quiz admin',
      role: 'admin',
      permissions: [],
      mustChangePassword: false,
      tokenVersion: 0,
    };
    const db = connection.db!;
    try {
      await db.collection('courses').insertOne({
        _id: isolatedCourseId,
        code: courseCode,
        name: 'Quiz V2 fixture',
        isActive: true,
      });
      await db.collection('course_registrations').insertOne({
        studentId,
        courses: [courseCode],
        status: 'approved',
        createdAt: new Date(),
      });
      const payload = {
        presentationVersion: 2 as const,
        draftKey: randomUUID(),
        courseId: String(isolatedCourseId),
        title: '',
        durationMinutes: 15,
        resultsReleaseMode: 'manual' as const,
        questions: [],
      };
      const draft = await service.create(actor, payload);
      const draftId = String(draft._id);
      expect((await service.create(actor, payload))._id).toEqual(draft._id);
      expect(draft).toMatchObject({ isPublished: false, revision: 0 });
      await expect(
        service.update(draftId, actor, { revision: 0, isPublished: true }),
      ).rejects.toThrow();

      const multipleChoice = {
        id: 'v2-mcq',
        type: 'mcq' as const,
        text: 'Choose a value',
        options: ['one', 'two'],
        optionImages: [
          { optionIndex: 1, imageId: String(new Types.ObjectId()) },
        ],
        correctOptionIndex: 1,
        points: 0.5,
      };
      const trueFalse = {
        id: 'v2-tf',
        type: 'true_false' as const,
        text: 'Confirm the statement',
        options: ['True', 'False'],
        correctOptionIndex: 0,
        points: 0.25,
      };
      const edited = await service.update(draftId, actor, {
        revision: 0,
        title: 'Fractional V2 quiz',
        randomizeQuestions: true,
        deliveryQuotas: [
          { type: 'mcq', points: 0.5, count: 1 },
          { type: 'true_false', points: 0.25, count: 1 },
        ],
        questions: [trueFalse, multipleChoice],
        allowReview: true,
      });
      expect(edited).toMatchObject({ totalMarks: 0.75, passingMarks: 0.375 });
      await expect(
        service.update(draftId, actor, { revision: 0, title: 'Stale edit' }),
      ).rejects.toThrow('updated elsewhere');
      const published = await service.update(draftId, actor, {
        revision: edited.revision,
        isPublished: true,
      });
      const bankQuestionId = published.questions.find(
        (question) => question.id === multipleChoice.id,
      )?.bankQuestionId;
      expect(bankQuestionId).toBeDefined();
      await bank.update(String(isolatedCourseId), bankQuestionId!, actor, {
        ...multipleChoice,
        text: 'Updated bank question',
        optionImages: [],
      });
      await bank.archive(String(isolatedCourseId), bankQuestionId!, actor);
      const archived = await bank.list(String(isolatedCourseId), actor, {
        status: 'archived',
      });
      expect(archived.items.map((item) => String(item._id))).toContain(
        bankQuestionId,
      );
      const active = await bank.list(String(isolatedCourseId), actor, {});
      expect(active.items.map((item) => String(item._id))).not.toContain(
        bankQuestionId,
      );
      await bank.restore(String(isolatedCourseId), bankQuestionId!, actor);
      const restored = await bank.list(String(isolatedCourseId), actor, {});
      expect(restored.items.map((item) => String(item._id))).toContain(
        bankQuestionId,
      );
      await bank.archive(String(isolatedCourseId), bankQuestionId!, actor);
      await expect(
        service.update(draftId, actor, { title: 'Edit after publication' }),
      ).rejects.toThrow('locked after publishing');

      const attemptsStarted = await Promise.all([
        service.startQuizAttempt(draftId, String(studentId)),
        service.startQuizAttempt(draftId, String(studentId)),
      ]);
      expect(attemptsStarted[0].attemptId).toEqual(
        attemptsStarted[1].attemptId,
      );
      const assigned = attemptsStarted[0].quiz.questions;
      expect(assigned.map((question) => question.id)).toEqual([
        multipleChoice.id,
        trueFalse.id,
      ]);
      expect(assigned[0].text).toBe(multipleChoice.text);
      expect(assigned[0]).not.toHaveProperty('correctOptionIndex');
      expect(assigned[0]).not.toHaveProperty('optionImages');
      expect(assigned[0].imageOptionIndices).toEqual([1]);
      await expect(
        service.getStudentQuestionImage(
          draftId,
          String(studentId),
          multipleChoice.id,
          false,
          1,
        ),
      ).resolves.toMatchObject({
        imageId: multipleChoice.optionImages[0].imageId,
      });
      const selected = [
        { questionId: multipleChoice.id, selectedOptionIndex: 1 },
      ];
      const save = jest.spyOn(submissions.prototype, 'save');
      save.mockRejectedValueOnce(
        new Error('Transient submission write failure'),
      );
      try {
        await expect(
          service.submitQuiz(draftId, String(studentId), { answers: selected }),
        ).rejects.toMatchObject({
          response: expect.objectContaining({
            code: 'QUIZ_FINALIZATION_PENDING',
          }),
          status: 503,
        });
      } finally {
        save.mockRestore();
      }
      await expect(
        service.getMyQuizSubmission(draftId, String(studentId)),
      ).resolves.toBeNull();
      const submitted = await service.submitQuiz(draftId, String(studentId), {
        answers: [{ questionId: multipleChoice.id, selectedOptionIndex: 0 }],
      });
      expect(submitted.score).toBeUndefined();
      const staffSubmissions = await service.getSubmissions(draftId, actor);
      expect(staffSubmissions).toHaveLength(1);
      expect(staffSubmissions[0]).toMatchObject({
        score: 0.5,
        assignedQuestions: [
          expect.objectContaining({ id: multipleChoice.id }),
          expect.objectContaining({ id: trueFalse.id }),
        ],
        answers: [
          expect.objectContaining({
            questionId: multipleChoice.id,
            selectedOptionIndex: 1,
          }),
          expect.objectContaining({
            questionId: trueFalse.id,
            selectedOptionIndex: -1,
          }),
        ],
      });
      await expect(
        service.getStudentQuestionImage(
          draftId,
          String(studentId),
          multipleChoice.id,
          true,
          1,
        ),
      ).rejects.toThrow('review is unavailable');
      await service.update(draftId, actor, { publishResults: true });
      const profileRead = jest
        .spyOn(connection.model(StudentProfile.name), 'findOne')
        .mockImplementationOnce(() => {
          throw new Error('Profile lookup unavailable');
        });
      try {
        await expect(
          service.getMyQuizSubmission(draftId, String(studentId)),
        ).resolves.toMatchObject({
          submittedAt: submitted.submittedAt,
          score: undefined,
          publishResults: false,
        });
      } finally {
        profileRead.mockRestore();
      }
      const review = await service.getQuizReview(draftId, String(studentId));
      expect(review.submission).toMatchObject({
        score: 0.5,
        totalMarks: 0.75,
        percentage: 66.67,
        isPassed: true,
      });
      expect(review.questions[0].text).toBe(multipleChoice.text);
      expect(review.questions[0].imageOptionIndices).toEqual([1]);
      await expect(
        service.getStudentQuestionImage(
          draftId,
          String(studentId),
          multipleChoice.id,
          true,
          1,
        ),
      ).resolves.toMatchObject({
        imageId: multipleChoice.optionImages[0].imageId,
      });
    } finally {
      await Promise.all([
        attempts.deleteMany({ courseId: isolatedCourseId }),
        submissions.deleteMany({ courseId: isolatedCourseId }),
        db.collection('courses').deleteOne({ _id: isolatedCourseId }),
        db.collection('course_registrations').deleteMany({ studentId }),
        db.collection('quizzes').deleteMany({ courseId: isolatedCourseId }),
        db.collection('question_bank_questions').deleteMany({
          courseId: isolatedCourseId,
        }),
      ]);
    }
  });

  it('retains the claimed answers when the submission write fails and retries the job', async () => {
    const { attempt, studentId } = await seed(-20_000);
    const save = jest.spyOn(submissions.prototype, 'save');
    save.mockRejectedValueOnce(new Error('Transient MongoDB write failure'));
    try {
      await expect(
        service.handleAutoSubmitJob(
          String(attempt._id),
          String(quizId),
          studentId,
        ),
      ).rejects.toThrow('Transient MongoDB write failure');
    } finally {
      save.mockRestore();
    }
    const pending = await attempts.findById(attempt._id).lean();
    expect(pending).toMatchObject({
      status: 'in_progress',
      finalization: { status: 'timed_out', answers: correct },
    });
    await service.handleAutoSubmitJob(
      String(attempt._id),
      String(quizId),
      studentId,
    );
    const submitted = await service.submitQuiz(String(quizId), studentId, {
      answers: wrong,
    });
    const saved = await submissions
      .find({ quizId, studentId: new Types.ObjectId(studentId) })
      .lean();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ score: 1, answers: correct });
    expect(submitted.submittedAt).toEqual(saved[0].submittedAt);
    await expect(attempts.findById(attempt._id).lean()).resolves.toMatchObject({
      status: 'timed_out',
    });
  });

  it('acknowledges concurrent submissions once and ignores a different retry payload', async () => {
    const { attempt, studentId } = await seed(30_000);
    const receipt = await Promise.all(
      Array.from({ length: 8 }, () =>
        service.submitQuiz(String(quizId), studentId, { answers: correct }),
      ),
    );
    expect(
      new Set(receipt.map(({ submittedAt }) => submittedAt.getTime())).size,
    ).toBe(1);
    const duplicate = await service.submitQuiz(String(quizId), studentId, {
      answers: wrong,
    });
    expect(duplicate.submittedAt).toEqual(receipt[0].submittedAt);
    const saved = await submissions
      .find({ quizId, studentId: new Types.ObjectId(studentId) })
      .lean();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ score: 1, answers: correct });
    const finalized = await attempts.findById(attempt._id).lean();
    expect(finalized?.status).toBe('submitted');
    expect(finalized?.finalization).toBeUndefined();
  });

  it('uses the ingress time and keeps late draft answers out of the final submission', async () => {
    const beforeDeadline = await seed(-2000);
    await service.submitQuiz(
      String(quizId),
      beforeDeadline.studentId,
      { answers: wrong },
      new Date(beforeDeadline.attempt.expiresAt.getTime() - 1),
    );
    await expect(
      submissions
        .findOne({
          quizId,
          studentId: new Types.ObjectId(beforeDeadline.studentId),
        })
        .lean(),
    ).resolves.toMatchObject({ score: 0, answers: wrong });
    const afterDeadline = await seed(-20_000);
    await expect(
      service.saveDraft(String(quizId), afterDeadline.studentId, {
        answers: wrong,
      }),
    ).resolves.toMatchObject({ success: false });
    await Promise.all([
      service.submitQuiz(String(quizId), afterDeadline.studentId, {
        answers: wrong,
      }),
      service.handleAutoSubmitJob(
        String(afterDeadline.attempt._id),
        String(quizId),
        afterDeadline.studentId,
      ),
    ]);
    const saved = await submissions
      .find({ quizId, studentId: new Types.ObjectId(afterDeadline.studentId) })
      .lean();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      score: 1,
      answers: correct,
      submittedAt: afterDeadline.attempt.expiresAt,
      durationSeconds: Math.round(
        (afterDeadline.attempt.expiresAt.getTime() -
          afterDeadline.attempt.startedAt.getTime()) /
          1000,
      ),
    });
  });

  it('persists the strict-mode exit and its finalization together', async () => {
    const { attempt, studentId } = await seed(30_000);
    await connection
      .db!.collection('quizzes')
      .updateOne({ _id: quizId }, { $set: { allowResume: false } });
    const warning = await service.recordExit(String(quizId), studentId, {
      answers: wrong,
      reason: 'visibilitychange',
    });
    expect(warning).toMatchObject({ status: 'warning', exitCount: 1 });
    const save = jest.spyOn(submissions.prototype, 'save');
    save.mockRejectedValueOnce(new Error('Interrupted strict-mode submission'));
    try {
      await expect(
        service.recordExit(String(quizId), studentId, {
          answers: correct,
          reason: 'visibilitychange',
        }),
      ).rejects.toThrow('Interrupted strict-mode submission');
    } finally {
      save.mockRestore();
    }
    await expect(attempts.findById(attempt._id).lean()).resolves.toMatchObject({
      status: 'in_progress',
      exitCount: 2,
      finalization: { status: 'terminated_by_exit', answers: correct },
    });
    await service.handleAutoSubmitJob(
      String(attempt._id),
      String(quizId),
      studentId,
    );
    await expect(attempts.findById(attempt._id).lean()).resolves.toMatchObject({
      status: 'terminated_by_exit',
    });
  });
});
