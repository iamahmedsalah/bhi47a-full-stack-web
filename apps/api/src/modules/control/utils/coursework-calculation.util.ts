import { createHash } from 'node:crypto';
import {
  GRADE_SCALE,
  OFFICIAL_POINTS_SCALE_VERSION,
  validateMark,
  type ControlSchemeComponent,
} from '@student-portal/shared';
import {
  evaluateOfficialResult,
  type ResultPolicy,
} from './official-result.util';

export interface CourseworkSourceMark {
  grade: number;
  status: string;
  rev?: number;
}

export interface CourseworkAdjustmentExplanation {
  reason:
    | 'applied'
    | 'incomplete'
    | 'absent'
    | 'final_minimum'
    | 'already_passing'
    | 'boost_limit'
    | 'coursework_maximum'
    | 'below_pass'
    | 'highest_grade'
    | 'grade_gap'
    | 'mark_step';
  required?: number;
  targetGrade?: string;
  threshold?: number;
}

const integer = (value: number) => Math.round(value * 100);
const rulesVersion = 1;

export function courseworkFingerprint(
  components: readonly ControlSchemeComponent[],
  policy: ResultPolicy,
  midterm?: CourseworkSourceMark,
  final?: CourseworkSourceMark,
) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        rulesVersion,
        OFFICIAL_POINTS_SCALE_VERSION,
        components.map(({ key, max, step, enabled }) => [
          key,
          max,
          step,
          enabled,
        ]),
        policy.passPercentage,
        policy.finalMinimumPercentage,
        policy.courseworkAutomation?.lowIc ?? null,
        ...[midterm, final].map((mark) =>
          mark ? [mark.grade, mark.status, mark.rev ?? 0] : null,
        ),
      ]),
    )
    .digest('hex');
}

function stableMark(seed: string, min: number, max: number) {
  const number = createHash('sha256')
    .update(`${rulesVersion}:${seed}`)
    .digest()
    .readUInt32BE();
  return min + (number % (max - min + 1));
}

export function scaleCourseworkBase(
  base: number,
  component: ControlSchemeComponent,
) {
  const maximum = integer(component.max);
  const step = integer(component.step);
  return (
    (Math.min(
      Math.floor(maximum / step),
      Math.round((base * maximum) / (20 * step)),
    ) *
      step) /
    100
  );
}

export function calculateAutomaticCoursework(
  components: ControlSchemeComponent[],
  policy: ResultPolicy,
  seed: string,
  midterm?: CourseworkSourceMark,
  final?: CourseworkSourceMark,
) {
  const coursework = components.find(
    (component) => component.key === 'coursework',
  );
  const midtermRule = components.find(
    (component) => component.key === 'midterm',
  );
  const finalRule = components.find((component) => component.key === 'final');
  if (!coursework?.enabled || !midtermRule?.enabled || !finalRule?.enabled)
    return { reason: 'scheme' } as const;
  if (!midterm || !final) return { reason: 'unentered' } as const;
  if (
    (midterm.status === 'present' &&
      validateMark(midterm.grade, midtermRule)) ||
    (final.status === 'present' && validateMark(final.grade, finalRule))
  )
    return { reason: 'invalid_source' } as const;

  const midtermValue =
    midterm.status === 'present' ? integer(midterm.grade) : 0;
  const finalValue = final.status === 'present' ? integer(final.grade) : 0;
  const midtermBand = (threshold: number) =>
    midtermValue * 30 >= threshold * integer(midtermRule.max);
  let base: number;
  let baseSource: 'midterm' | 'final' | 'range' | 'incomplete';
  if (final.status === 'incomplete' && midterm.status === 'present') {
    if (!midtermBand(15) && !policy.courseworkAutomation?.lowIc)
      return { reason: 'ic_review' } as const;
    base = midtermBand(18) ? 14 : midtermBand(15) ? 12 : stableMark(seed, 7, 8);
    baseSource = 'incomplete';
  } else if (final.status === 'absent' && midterm.status === 'present') {
    base = stableMark(seed, 4, 7);
    baseSource = 'range';
  } else if (
    final.status === 'present' &&
    (midterm.status === 'present' ||
      midterm.status === 'absent' ||
      midterm.status === 'banned')
  ) {
    if (midtermValue > 0) {
      base =
        [
          [27, 20],
          [25, 19],
          [23, 18],
          [21, 17],
          [19, 16],
          [15, 15],
        ].find(([threshold]) => midtermBand(threshold))?.[1] ?? 14;
      baseSource = 'midterm';
    } else if (finalValue * 50 >= 32 * integer(finalRule.max)) {
      base = 18;
      baseSource = 'final';
    } else {
      base = stableMark(seed, 4, 7);
      baseSource = 'range';
    }
  } else {
    return { reason: 'special_state' } as const;
  }

  const maximum = integer(coursework.max);
  const step = integer(coursework.step);
  if (!step) return { reason: 'scheme' } as const;
  const scaled = integer(scaleCourseworkBase(base, coursework));
  const totalMax = maximum + integer(midtermRule.max) + integer(finalRule.max);
  const initialTotal = midtermValue + finalValue + scaled;
  let passingBoost = 0;
  let upgrade = 0;
  const blocked: CourseworkAdjustmentExplanation =
    final.status === 'incomplete'
      ? { reason: 'incomplete' }
      : final.status === 'absent'
        ? { reason: 'absent' }
        : { reason: 'final_minimum', threshold: policy.finalMinimumPercentage };
  let boostExplanation = blocked;
  let upgradeExplanation = blocked;
  if (
    final.status === 'present' &&
    finalValue * 10000 >=
      integer(policy.finalMinimumPercentage) * integer(finalRule.max)
  ) {
    const passGap =
      Math.ceil(
        (integer(policy.passPercentage) * totalMax - initialTotal * 10000) /
          (10000 * step),
      ) * step;
    const needed = passGap / 100;
    if (passGap <= 0) {
      boostExplanation = {
        reason: 'already_passing',
        threshold: policy.passPercentage,
      };
    } else if (passGap > 300) {
      boostExplanation = { reason: 'boost_limit', required: needed };
    } else if (scaled + passGap > maximum) {
      boostExplanation = { reason: 'coursework_maximum', required: needed };
    } else {
      passingBoost = passGap;
      boostExplanation = {
        reason: 'applied',
        threshold: policy.passPercentage,
      };
    }
    const total = initialTotal + passingBoost;
    const nextBand = GRADE_SCALE.findLast(
      (level) =>
        level.points > 0 && level.minPercentage * totalMax > total * 100,
    );
    if (total * 10000 < integer(policy.passPercentage) * totalMax) {
      upgradeExplanation = {
        reason: 'below_pass',
        threshold: policy.passPercentage,
      };
    } else if (!nextBand) {
      upgradeExplanation = { reason: 'highest_grade' };
    } else {
      const gap = nextBand.minPercentage * totalMax - total * 100;
      const targetGrade = nextBand.letter;
      if (gap !== 10000) {
        upgradeExplanation = {
          reason: 'grade_gap',
          required: gap / 10000,
          targetGrade,
        };
      } else if (100 % step !== 0) {
        upgradeExplanation = { reason: 'mark_step' };
      } else if (scaled + passingBoost + 100 > maximum) {
        upgradeExplanation = { reason: 'coursework_maximum', required: 1 };
      } else {
        upgrade = 100;
        upgradeExplanation = { reason: 'applied', targetGrade };
      }
    }
  }
  const score = (scaled + passingBoost + upgrade) / 100;
  const outcome = evaluateOfficialResult(
    components,
    {
      coursework: { score, status: 'present' },
      midterm: { score: midtermValue / 100, status: midterm.status },
      final: { score: finalValue / 100, status: final.status },
    },
    policy,
  );
  return {
    score,
    base: scaled / 100,
    passingBoost: passingBoost / 100,
    upgrade: upgrade / 100,
    total: outcome.total,
    letterGrade: outcome.letterGrade,
    gradePoints: outcome.gradePoints,
    explanation: {
      baseSource,
      initialTotal: initialTotal / 100,
      totalMaximum: totalMax / 100,
      courseworkMaximum: maximum / 100,
      markStep: step / 100,
      boost: boostExplanation,
      upgrade: upgradeExplanation,
    },
  };
}

export function hasStaleCoursework(
  marks: Array<
    CourseworkSourceMark & {
      examType: string;
      courseworkCalculation?: { fingerprint: string; lowIc?: boolean };
    }
  >,
  components: ControlSchemeComponent[],
  policy: ResultPolicy,
) {
  const coursework = marks.find((mark) => mark.examType === 'coursework');
  if (!coursework?.courseworkCalculation) return false;
  const { fingerprint, lowIc } = coursework.courseworkCalculation;
  return (
    fingerprint !==
    courseworkFingerprint(
      components,
      lowIc === undefined
        ? policy
        : { ...policy, courseworkAutomation: { lowIc } },
      marks.find((mark) => mark.examType === 'midterm'),
      marks.find((mark) => mark.examType === 'final'),
    )
  );
}
