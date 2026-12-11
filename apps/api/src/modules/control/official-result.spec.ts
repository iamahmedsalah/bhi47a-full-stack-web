import {
  DEFAULT_CONTROL_COMPONENTS,
  calculateGradeScale,
} from '@student-portal/shared';
import {
  DEFAULT_RESULT_POLICY,
  evaluateOfficialResult,
  regradeSavedOfficialResult,
} from './utils/official-result.util';
import { mergeAcademicCourseProgress } from '../registrations/utils/academic-course-progress.util';

const components = DEFAULT_CONTROL_COMPONENTS.map((c) => ({
  ...c,
  max: c.key === 'midterm' ? 20 : c.key === 'final' ? 60 : c.max,
  enabled: true,
}));
const marks = {
  coursework: { score: 17, status: 'present' },
  midterm: { score: 15, status: 'present' },
  final: { score: 48, status: 'present' },
};
describe('Official Control course results', () => {
  it.each([
    ['standard', 'W'],
    ['military', 'MW'],
  ] as const)(
    'publishes %s withdrawal without awarding a total or GPA points',
    (withdrawalKind, letterGrade) => {
      expect(
        evaluateOfficialResult(
          components,
          {
            ...marks,
            final: { score: null, status: 'withdrawn', withdrawalKind },
          },
          DEFAULT_RESULT_POLICY,
        ),
      ).toMatchObject({
        official: false,
        total: null,
        percentage: null,
        gradePoints: null,
        letterGrade,
      });
    },
  );

  it.each([
    [95, 'A+', 4],
    [94.99, 'A+', 4],
    [90, 'A+', 4],
    [89.99, 'A', 3.7],
    [85, 'A', 3.7],
    [84.99, 'B+', 3.3],
    [80, 'B+', 3.3],
    [79.99, 'B', 3],
    [72, 'C+', 2.7],
    [71.99, 'C+', 2.7],
    [65, 'C', 2.4],
    [64.99, 'D+', 2.3],
    [55, 'D', 2],
    [54.99, 'D', 2],
    [50, 'D', 2],
    [49.99, 'F', 0],
  ])(
    'calculates the official letter and points for %p marks out of 100',
    (total, letterGrade, gradePoints) => {
      const result = evaluateOfficialResult(
        components,
        {
          coursework: { status: 'present', score: 20 },
          midterm: { status: 'present', score: 20 },
          final: { status: 'present', score: total - 40 },
        },
        DEFAULT_RESULT_POLICY,
      );
      expect(result).toMatchObject({
        total,
        totalMax: 100,
        letterGrade,
        gradePoints,
      });
    },
  );

  it('only regrades saved eligible totals out of 100 and preserves components', () => {
    const previous = {
      ...evaluateOfficialResult(components, marks, DEFAULT_RESULT_POLICY),
      letterGrade: 'B',
      gradePoints: 3,
    };
    expect(regradeSavedOfficialResult(previous)).toMatchObject({
      total: 80,
      totalMax: 100,
      gradePoints: 3.3,
      letterGrade: 'B+',
      components: previous.components,
    });
    expect(
      regradeSavedOfficialResult({ ...previous, totalMax: 105 }),
    ).toBeNull();
    expect(
      regradeSavedOfficialResult({
        ...previous,
        passed: false,
        letterGrade: 'FX',
      }),
    ).toBeNull();
  });
  it('can release an explicit IC status without a numeric outcome or GPA points', () => {
    const result = evaluateOfficialResult(
      components,
      {
        ...marks,
        final: { score: null, status: 'incomplete' },
      },
      DEFAULT_RESULT_POLICY,
    );
    expect(result).toMatchObject({
      official: false,
      incomplete: true,
      total: null,
      gradePoints: null,
      letterGrade: 'IC',
    });
    const missing = evaluateOfficialResult(
      components,
      {
        final: { score: null, status: 'incomplete' },
      },
      DEFAULT_RESULT_POLICY,
    );
    expect(missing.incomplete).toBe(false);
  });
  it.each([
    ['banned', 'FX'],
    ['incomplete', 'IC'],
    ['absent', 'F'],
    ['present', 'F'],
  ])('classifies %s as %s without passing credit', (status, letter) => {
    expect(calculateGradeScale(20, status)).toMatchObject({
      letter,
      points: 0,
      isPass: false,
    });
  });
  it.each(['absent', 'banned'])(
    'keeps coursework and midterm contributions when the final is %s',
    (status) => {
      const result = evaluateOfficialResult(
        components,
        {
          ...marks,
          final: { status, score: null },
        },
        DEFAULT_RESULT_POLICY,
      );
      expect(result).toMatchObject({
        official: true,
        total: 32,
        totalMax: 100,
        passed: false,
        gradePoints: 0,
        letterGrade: status === 'banned' ? 'FX' : 'F',
      });
      expect(
        result.components.find((item) => item.key === 'midterm')?.value,
      ).toBe(15);
      expect(
        result.components.find((item) => item.key === 'coursework')?.value,
      ).toBe(17);
    },
  );
  it.each(['absent', 'banned'])(
    'keeps a %s midterm independent from a present final',
    (status) => {
      const entries = {
        ...marks,
        midterm: { score: null, status },
        final: { score: 60, status: 'present' },
      };
      expect(
        evaluateOfficialResult(components, entries, DEFAULT_RESULT_POLICY),
      ).toMatchObject({ official: true, total: 77, passed: true });
      expect(entries.midterm.status).toBe(status);
      expect(entries.final.status).toBe('present');
    },
  );
  it('calculates 17 + 15 + 48 exactly once as 80/100', () => {
    expect(
      evaluateOfficialResult(components, marks, DEFAULT_RESULT_POLICY),
    ).toMatchObject({
      official: true,
      total: 80,
      totalMax: 100,
      passed: true,
      percentage: 80,
    });
  });
  it.each(['excused', 'incomplete', 'withheld'])(
    'does not publish a numeric official result with %s',
    (status) => {
      expect(
        evaluateOfficialResult(
          components,
          { ...marks, final: { score: 48, status } },
          DEFAULT_RESULT_POLICY,
        ).official,
      ).toBe(false);
    },
  );
  it('fails an absent final regardless of the other contributions', () => {
    expect(
      evaluateOfficialResult(
        components,
        { ...marks, final: { score: 0, status: 'absent' } },
        DEFAULT_RESULT_POLICY,
      ),
    ).toMatchObject({ official: true, passed: false, gradePoints: 0 });
  });
  it('uses the configured final minimum and pass threshold', () => {
    expect(
      evaluateOfficialResult(components, marks, {
        ...DEFAULT_RESULT_POLICY,
        finalMinimumPercentage: 85,
      }).passed,
    ).toBe(false);
    expect(
      evaluateOfficialResult(components, marks, {
        ...DEFAULT_RESULT_POLICY,
        passPercentage: 81,
      }).passed,
    ).toBe(false);
  });
  const attempt = (
    academicYear: string,
    grade: number,
    semester = 'first',
  ) => ({
    courseCode: 'CS101',
    examType: 'final',
    academicYear,
    semester,
    grade,
    maxGrade: 100,
    status: 'present',
  });
  it('retains the older passing attempt when the new attempt is lower without combining marks', () => {
    const result = mergeAcademicCourseProgress({
      completedCourses: ['CS101'],
      grades: [attempt('2025-2026', 90), attempt('2026-2027', 20)],
      courseCredits: { CS101: 3 },
    });
    expect(result).toMatchObject({
      completedCourses: ['CS101'],
      failedCourses: [],
      gradedCredits: 3,
      calculatedGpa: calculateGradeScale(90, 'present').points,
    });
    expect(result.courseResults).toHaveLength(1);
  });
  it('selects best when the latest approved policy requests it', () => {
    expect(
      mergeAcademicCourseProgress({
        grades: [
          attempt('2025-2026', 90),
          { ...attempt('2026-2027', 20), retakePolicy: 'best' },
        ],
      }).completedCourses,
    ).toEqual(['CS101']);
  });
  it('does not let a newer midterm replace a finalized prior attempt', () => {
    expect(
      mergeAcademicCourseProgress({
        grades: [
          attempt('2025-2026', 90),
          { ...attempt('2026-2027', 10), examType: 'midterm' },
        ],
      }).courseResults[0].percentage,
    ).toBe(90);
  });
  it('uses the official course result instead of summing the components a second time', () => {
    const result = evaluateOfficialResult(
      components,
      marks,
      DEFAULT_RESULT_POLICY,
    );
    const progress = mergeAcademicCourseProgress({
      grades: [
        { ...attempt('2026-2027', 80), officialResult: result },
        { ...attempt('2026-2027', 15), examType: 'midterm', maxGrade: 20 },
      ],
    });
    expect(progress.courseResults[0].percentage).toBe(80);
  });
});
