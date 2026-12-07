import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import mongoose, { Types, type Connection } from 'mongoose';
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
import { createFixtureIndexes } from './fixture-indexes';

describe('Durable quiz finalization', () => {
  let connection: Connection;
  let service: QuizzesService;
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
    attempts = connection.model(QuizAttempt.name, QuizAttemptSchema);
    submissions = connection.model(QuizSubmission.name, QuizSubmissionSchema);
    const module = await Test.createTestingModule({
      providers: [
        QuizzesService,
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
        { provide: NotificationsService, useValue: {} },
        { provide: QuizQuestionExcelService, useValue: {} },
      ],
    }).compile();
    service = module.get(QuizzesService);
    await Promise.all([
      createFixtureIndexes(attempts),
      createFixtureIndexes(submissions),
    ]);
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
    expect(saved[0]).toMatchObject({ score: 1, answers: correct });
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
