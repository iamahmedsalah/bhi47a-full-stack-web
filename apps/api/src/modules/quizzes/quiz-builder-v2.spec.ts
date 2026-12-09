import { describe, expect, it } from '@jest/globals';
import * as ExcelJS from 'exceljs';
import { analyzeQuiz } from './quiz-analytics';
import { questionContentHash } from './quiz-question.policy';
import {
  attemptQuestions,
  selectAttemptQuestions,
  validateRandomization,
} from './quiz-randomization.policy';
import { gradeQuiz } from './quiz-scoring.policy';
import type { Quiz, QuizQuestion } from './schemas/quiz.schema';
import { quizImageFormat } from './services/quiz-image.service';
import { QuizQuestionExcelService } from './services/quiz-question-excel.service';

const question = (
  id: string,
  points: number,
  type: QuizQuestion['type'] = 'mcq',
): QuizQuestion => ({
  id,
  text: `Example ${id}`,
  type,
  points,
  correctOptionIndex: 0,
  options: type === 'mcq' ? ['A', 'B', 'C', 'D'] : ['True', 'False'],
});

describe('Quiz Builder V2', () => {
  it('uses correct answer identity when MCQ answers are reordered and scopes image identity to the content', () => {
    const first = question('a', 1);
    const duplicate = {
      ...first,
      text: '  EXAMPLE   A  ',
      options: ['B', 'D', 'A', 'C'],
      correctOptionIndex: 2,
      points: 0.25,
    };
    expect(questionContentHash(duplicate)).toBe(questionContentHash(first));
    expect(
      questionContentHash({ ...duplicate, correctOptionIndex: 1 }),
    ).not.toBe(questionContentHash(first));
    expect(
      questionContentHash({ ...duplicate, imageId: 'different-image' }),
    ).not.toBe(questionContentHash(first));
  });

  it('draws exact mark buckets, keeps MCQ first, and preserves assigned snapshots after a bank edit', () => {
    const questions = [
      question('tf1', 0.25, 'true_false'),
      question('tf2', 0.25, 'true_false'),
      question('mcq1', 1),
      question('mcq2', 1),
      question('mcq3', 0.5),
      question('mcq4', 0.5),
    ];
    const quiz = {
      presentationVersion: 2,
      randomizeQuestions: true,
      questions,
      deliveryQuotas: [
        { type: 'mcq', points: 1, count: 1 },
        { type: 'mcq', points: 0.5, count: 1 },
        { type: 'true_false', points: 0.25, count: 1 },
      ],
    } satisfies Partial<Quiz> & { questions: QuizQuestion[] };
    expect(validateRandomization(quiz)).toBe(1.75);
    for (let sample = 0; sample < 20; sample += 1) {
      const assignment = selectAttemptQuestions(quiz) ?? [];
      expect(assignment.map((item) => item.type)).toEqual([
        'mcq',
        'mcq',
        'true_false',
      ]);
      expect(assignment.map((item) => item.points).toSorted()).toEqual([
        0.25, 0.5, 1,
      ]);
      expect(new Set(assignment.map(({ id }) => id)).size).toBe(3);
      expect(
        attemptQuestions(
          { questions: [question('edited', 1)] },
          { assignedQuestions: assignment },
        ),
      ).toEqual(assignment);
    }
    expect(() =>
      validateRandomization({
        ...quiz,
        deliveryQuotas: [
          { type: 'mcq', count: 3, points: 1 },
          { type: 'true_false', count: 1, points: 0.25 },
        ],
      }),
    ).toThrow('Not enough mcq questions');
  });

  it('keeps fixed order within sections and requires both types on publication', () => {
    const questions = [
      question('tf', 0.25, 'true_false'),
      question('b', 1),
      question('a', 0.5),
    ];
    const quiz = { presentationVersion: 2 as const, questions };
    expect(validateRandomization(quiz)).toBe(1.75);
    expect(selectAttemptQuestions(quiz)?.map(({ id }) => id)).toEqual([
      'b',
      'a',
      'tf',
    ]);
    expect(() =>
      validateRandomization({ ...quiz, questions: [questions[0]] }),
    ).toThrow('each type');
  });

  it('grades across the exact 3.625 boundary and keeps the legacy passing threshold', () => {
    const questions = [
      ...Array.from({ length: 6 }, (_item, index) =>
        question(String(index), 1),
      ),
      question('half-a', 0.5),
      question('half-b', 0.5),
      question('quarter', 0.25, 'true_false'),
    ];
    const correct = new Map([
      ['0', 0],
      ['1', 0],
      ['2', 0],
      ['half-a', 0],
    ]);
    const quiz = {
      presentationVersion: 2 as const,
      totalMarks: 7.25,
      passingMarks: 3.625,
    };
    expect(gradeQuiz(quiz, questions, correct, true)).toMatchObject({
      score: 3.5,
      totalMarks: 7.25,
      percentage: 48.28,
      isPassed: false,
    });
    correct.set('quarter', 0);
    expect(gradeQuiz(quiz, questions, correct, true)).toMatchObject({
      score: 3.75,
      percentage: 51.72,
      isPassed: true,
    });
    expect(
      gradeQuiz(
        { totalMarks: 7.25, passingMarks: 4 },
        questions,
        correct,
        false,
      ).isPassed,
    ).toBe(false);
  });

  it('reports assigned-question denominators and numeric workbook marks without evaluating question text', async () => {
    const quizQuestions = [
      question('a', 0.25),
      { ...question('b', 0.5), text: '=1+1' },
      question('tf', 1, 'true_false'),
    ];
    const quiz = {
      title: 'V2 fixture',
      courseCode: 'V201',
      totalMarks: 1.25,
      passingMarks: 0.625,
    };
    const assignments = [
      [quizQuestions[0], quizQuestions[2]],
      [quizQuestions[1], quizQuestions[2]],
    ];
    const submissions = assignments.map((assignedQuestions, index) => ({
      ...gradeQuiz(
        { ...quiz, presentationVersion: 2 },
        assignedQuestions,
        new Map([[assignedQuestions[0].id, 0]]),
        true,
      ),
      assignedQuestions,
      studentCode: `S${index}`,
      studentName: 'Student',
      submittedAt: new Date(),
    }));
    const analytics = await analyzeQuiz(quizQuestions, submissions, 4);
    expect(analytics).toMatchObject({
      medianScore: 0.375,
      averageScore: 0.375,
      participationRate: 50,
    });
    expect(analytics.questions[0]).toMatchObject({
      assigned: 1,
      correct: 1,
      accuracy: 100,
    });
    expect(analytics.questions[2]).toMatchObject({
      assigned: 2,
      unanswered: 2,
      accuracy: 0,
    });
    const { buffer } =
      await new QuizQuestionExcelService().generateQuizAnalysisExcel(
        quiz,
        submissions,
        analytics,
      );
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
    );
    expect(workbook.worksheets).toHaveLength(5);
    expect(workbook.worksheets[1].getCell('E2').value).toBe(0.25);
    expect(workbook.worksheets[1].getCell('E2').numFmt).toBe('0.00');
    expect(workbook.worksheets[1].getCell('G2').value).toBe(0.2);
    expect(workbook.worksheets[2].getCell('A3').value).toBe('=1+1');
  });

  it('accepts quarter marks only on the versioned import and preserves original workbook row numbers', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Questions');
    sheet.getRow(1).values = [
      'question_text',
      'type',
      'correct_answer',
      'points',
    ];
    sheet.getRow(4).values = ['A quarter-mark question', 'TF', 'True', 0.25];
    sheet.getRow(6).values = ['Unsupported V2 marks', 'TF', 'True', 2];
    const file = Buffer.from(await workbook.xlsx.writeBuffer());
    const excel = new QuizQuestionExcelService();
    const v2 = await excel.parseQuestionsFile(file, 'quiz.xlsx', true);
    expect(v2.rows).toEqual([
      expect.objectContaining({
        rowNum: 4,
        question: expect.objectContaining({ points: 0.25 }),
      }),
    ]);
    expect(v2.errors[0]).toContain('6');
    const legacy = await excel.parseQuestionsFile(file, 'quiz.xlsx');
    expect(legacy.questions[0].points).toBe(2);
  });

  it('checks image content independently of names and extensions', () => {
    expect(quizImageFormat(Buffer.from('RIFF1234WEBPmore'))).toBe('webp');
    expect(
      quizImageFormat(Buffer.from('<svg>fake image</svg>')),
    ).toBeUndefined();
    expect(
      quizImageFormat(
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]),
      ),
    ).toBe('png');
  });
});
