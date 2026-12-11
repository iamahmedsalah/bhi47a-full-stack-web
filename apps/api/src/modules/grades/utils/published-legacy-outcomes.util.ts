import {
  DEFAULT_CONTROL_COMPONENTS,
  LEGACY_OFFICIAL_POINTS_SCALE_VERSION,
  officialScaleForTotal,
  validateMark,
} from '@student-portal/shared';
import {
  DEFAULT_RESULT_POLICY,
  evaluateOfficialResult,
} from '../../control/utils/official-result.util';
import type { Grade } from '../schemas/grade.schema';

export function publishedLegacyOutcomes<T extends Grade>(grades: T[]) {
  const historicalByAttempt = new Map<string, T[]>();
  const attemptKey = (grade: Grade) =>
    `${String(grade.studentId)}|${String(grade.courseId)}|${grade.academicYear}|${grade.semester}`;
  for (const grade of grades) {
    if (!grade.historicalImport || grade.controlManaged) continue;
    const key = attemptKey(grade);
    const attempt = historicalByAttempt.get(key) ?? [];
    attempt.push(grade);
    historicalByAttempt.set(key, attempt);
  }

  return grades.flatMap((grade) => {
    if (grade.examType !== 'final' || grade.controlManaged) return [];
    const historical = historicalByAttempt.get(attemptKey(grade));
    const verifiedAggregate =
      grade.maxGrade === 100 && historical?.length === 1;
    if (
      historical &&
      !verifiedAggregate &&
      historical.length !== DEFAULT_CONTROL_COMPONENTS.length
    )
      return [];

    // A legacy /100 total is a whole-course result. Other standalone final
    // marks are exam components and need a Control release to finalize a course.
    if (!historical && grade.maxGrade !== 100) return [];
    const inputs = historical ?? [grade];
    if (
      inputs.some(
        (mark) =>
          !Number.isFinite(mark.maxGrade) ||
          mark.maxGrade <= 0 ||
          validateMark(mark.grade, { max: mark.maxGrade, step: 0.01 }),
      )
    )
      return [];
    const marks = new Map(inputs.map((mark) => [mark.examType, mark]));
    const components = DEFAULT_CONTROL_COMPONENTS.flatMap((component) => {
      const mark = marks.get(component.key);
      return mark ? [{ ...component, max: mark.maxGrade }] : [];
    });
    if (
      historical &&
      !verifiedAggregate &&
      components.length !== DEFAULT_CONTROL_COMPONENTS.length
    )
      return [];
    const result = evaluateOfficialResult(
      components,
      Object.fromEntries(
        [...marks].map(([type, mark]) => [
          type,
          {
            score: mark.grade,
            status: mark.status,
          },
        ]),
      ),
      DEFAULT_RESULT_POLICY,
    );
    const legacyScale =
      result.passed &&
      result.total !== null &&
      grade.officialPointsScaleVersion === LEGACY_OFFICIAL_POINTS_SCALE_VERSION
        ? officialScaleForTotal(
            result.total,
            result.totalMax,
            LEGACY_OFFICIAL_POINTS_SCALE_VERSION,
          )
        : null;
    const officialResult = legacyScale
      ? {
          ...result,
          gradePoints: legacyScale.points,
          letterGrade: legacyScale.letter,
        }
      : result;
    return officialResult.official ? [{ ...grade, officialResult }] : [];
  });
}
