import { DEFAULT_CONTROL_COMPONENTS } from '@student-portal/shared';
import {
  calculateAutomaticCoursework,
  courseworkFingerprint,
  hasStaleCoursework,
  type CourseworkSourceMark,
} from './utils/coursework-calculation.util';
import { DEFAULT_RESULT_POLICY } from './utils/official-result.util';

// Workbook inputs and base marks, with upgrades and outcomes using the system scale.
const cases = [
  ['TEST-001', 30, 50, 20, 20, 0, 0, 20, 20, 100, 100, 'A+'],
  ['TEST-002', 27, 2, 20, 20, 0, 0, 20, 20, 49, 49, 'F'],
  ['TEST-003', 28, 40, 20, 20, 0, 0, 20, 20, 88, 88, 'A'],
  ['TEST-004', 29, 45, 20, 20, 0, 0, 20, 20, 94, 94, 'A+'],
  ['TEST-005', 25, 4, 19, 19, 0, 0, 19, 19, 48, 48, 'F'],
  ['TEST-006', 26, 3, 19, 19, 0, 0, 19, 19, 48, 48, 'F'],
  ['TEST-007', 23, 6, 18, 18, 0, 0, 18, 18, 47, 47, 'F'],
  ['TEST-008', 24, 7, 18, 18, 1, 0, 19, 19, 50, 50, 'D'],
  ['TEST-009', 21, 9, 17, 17, 3, 0, 20, 20, 50, 50, 'D'],
  ['TEST-010', 22, 9, 17, 17, 2, 0, 19, 19, 50, 50, 'D'],
  ['TEST-011', 19, 12, 16, 16, 3, 0, 19, 19, 50, 50, 'D'],
  ['TEST-012', 20, 11, 16, 16, 3, 0, 19, 19, 50, 50, 'D'],
  ['TEST-013', 15, 17, 15, 15, 3, 0, 18, 18, 50, 50, 'D'],
  ['TEST-014', 16, 17, 15, 15, 2, 0, 17, 17, 50, 50, 'D'],
  ['TEST-015', 17, 17, 15, 15, 1, 0, 16, 16, 50, 50, 'D'],
  ['TEST-016', 18, 17, 15, 15, 0, 0, 15, 15, 50, 50, 'D'],
  ['TEST-017', 14, 19, 14, 14, 3, 0, 17, 17, 50, 50, 'D'],
  ['TEST-018', 1, 31, 14, 14, 0, 0, 14, 14, 46, 46, 'F'],
  ['TEST-019', 10, 20, 14, 14, 0, 0, 14, 14, 44, 44, 'F'],
  ['TEST-020', 13, 19, 14, 14, 0, 0, 14, 14, 46, 46, 'F'],
  ['TEST-021', 24, 12, 18, 18, 0, 0, 18, 18, 54, 54, 'D'],
  ['TEST-022', 24, 22, 18, 18, 0, 1, 19, 19, 65, 65, 'C'],
  ['TEST-023', 24, 29, 18, 18, 0, 0, 18, 18, 71, 71, 'C+'],
  ['TEST-024', 24, 37, 18, 18, 0, 1, 19, 19, 80, 80, 'B+'],
  ['TEST-025', 24, 42, 18, 18, 0, 1, 19, 19, 85, 85, 'A'],
  ['TEST-026', 26, 44, 19, 19, 0, 1, 20, 20, 90, 90, 'A+'],
  ['TEST-027', 30, 44, 20, 20, 0, 0, 20, 20, 94, 94, 'A+'],
  ['TEST-028', 25, 45, 19, 19, 0, 1, 20, 20, 90, 90, 'A+'],
  ['TEST-029', 27, 47, 20, 20, 0, 0, 20, 20, 94, 94, 'A+'],
  ['TEST-030', 20, 18, 16, 16, 0, 0, 16, 16, 54, 54, 'D'],
  ['TEST-031', 0, 32, 18, 18, 0, 0, 18, 18, 50, 50, 'D'],
  ['TEST-032', 0, 31, 4, 7, 0, 0, 4, 7, 35, 38, 'F'],
  ['TEST-033', 'absent', 33, 18, 18, 0, 0, 18, 18, 51, 51, 'D'],
  ['TEST-034', 'banned', 50, 18, 18, 0, 0, 18, 18, 68, 68, 'C'],
  ['TEST-035', 'absent', 29, 4, 7, 0, 0, 4, 7, 33, 36, 'F'],
  ['TEST-036', 'banned', 0, 4, 7, 0, 0, 4, 7, 4, 7, 'F'],
  ['TEST-037', 0, 36, 18, 18, 0, 0, 18, 18, 54, 54, 'D'],
  ['TEST-038', 30, 'absent', 4, 7, 0, 0, 4, 7, null, null, null],
  ['TEST-039', 5, 'absent', 4, 7, 0, 0, 4, 7, null, null, null],
  ['TEST-040', 0, 'absent', 4, 7, 0, 0, 4, 7, null, null, null],
  ['TEST-041', 18, 'incomplete', 14, 14, 0, 0, 14, 14, null, null, 'IC'],
  ['TEST-042', 30, 'incomplete', 14, 14, 0, 0, 14, 14, null, null, 'IC'],
  ['TEST-043', 17, 'incomplete', 12, 12, 0, 0, 12, 12, null, null, 'IC'],
  ['TEST-044', 15, 'incomplete', 12, 12, 0, 0, 12, 12, null, null, 'IC'],
  ['TEST-045', 14, 'incomplete', 7, 8, 0, 0, 7, 8, null, null, 'IC'],
  ['TEST-046', 5, 'incomplete', 7, 8, 0, 0, 7, 8, null, null, 'IC'],
  ['TEST-047', 0, 'incomplete', 7, 8, 0, 0, 7, 8, null, null, 'IC'],
  [
    'TEST-048',
    'absent',
    'absent',
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
  ],
  [
    'TEST-049',
    20,
    'banned',
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
  ],
  ['TEST-050', 20, null, null, null, null, null, null, null, null, null, null],
] as const;

function mark(value: number | string | null): CourseworkSourceMark | undefined {
  if (value === null) return undefined;
  return typeof value === 'number'
    ? { status: 'present', grade: value }
    : { status: value, grade: 0 };
}

const components = [...DEFAULT_CONTROL_COMPONENTS];
const policy = {
  ...DEFAULT_RESULT_POLICY,
  courseworkAutomation: { lowIc: true },
};
const points: Record<string, number | null> = {
  'A+': 4,
  A: 3.7,
  'B+': 3.3,
  B: 3,
  'C+': 2.7,
  C: 2.4,
  'D+': 2.3,
  D: 2,
  F: 0,
  IC: null,
};

describe('Automatic coursework calculation', () => {
  it('explains the actual boost and upgrade decisions for the preview', () => {
    expect(
      calculateAutomaticCoursework(
        components,
        policy,
        'boost',
        mark(24),
        mark(7),
      ),
    ).toMatchObject({
      passingBoost: 1,
      upgrade: 0,
      explanation: {
        baseSource: 'midterm',
        initialTotal: 49,
        boost: { reason: 'applied', threshold: 50 },
        upgrade: { reason: 'grade_gap', required: 10, targetGrade: 'D+' },
      },
    });
    expect(
      calculateAutomaticCoursework(
        components,
        policy,
        'maximum',
        mark(27),
        mark(2),
      ),
    ).toMatchObject({
      passingBoost: 0,
      explanation: {
        boost: { reason: 'coursework_maximum', required: 1 },
        upgrade: { reason: 'below_pass' },
      },
    });
    expect(
      calculateAutomaticCoursework(
        components,
        policy,
        'upgrade',
        mark(24),
        mark(37),
      ),
    ).toMatchObject({
      passingBoost: 0,
      upgrade: 1,
      explanation: {
        boost: { reason: 'already_passing' },
        upgrade: { reason: 'applied', targetGrade: 'B+' },
      },
    });
    expect(
      calculateAutomaticCoursework(
        components,
        policy,
        'ic',
        mark(18),
        mark('incomplete'),
      ),
    ).toMatchObject({
      explanation: {
        boost: { reason: 'incomplete' },
        upgrade: { reason: 'incomplete' },
      },
    });
  });

  it('returns a grading scheme reason when a source component is disabled', () => {
    const scheme = components.map((component) =>
      component.key === 'final' ? { ...component, enabled: false } : component,
    );
    expect(
      calculateAutomaticCoursework(
        scheme,
        policy,
        'disabled-final',
        mark(24),
        mark(29),
      ),
    ).toEqual({ reason: 'scheme' });
  });

  it.each(cases)(
    '%s matches the workbook case under the system scale',
    (
      id,
      m,
      f,
      baseMin,
      baseMax,
      boost,
      upgrade,
      min,
      max,
      totalMin,
      totalMax,
      letter,
    ) => {
      const result = calculateAutomaticCoursework(
        components,
        policy,
        id,
        mark(m),
        mark(f),
      );
      expect(
        calculateAutomaticCoursework(components, policy, id, mark(m), mark(f)),
      ).toEqual(result);
      if (baseMin === null) {
        expect(result.reason).toBe(f === null ? 'unentered' : 'special_state');
        return;
      }
      expect(result.base).toBeGreaterThanOrEqual(baseMin);
      expect(result.base).toBeLessThanOrEqual(baseMax!);
      expect(result.passingBoost).toBe(boost);
      expect(result.upgrade).toBe(upgrade);
      expect(result.score).toBeGreaterThanOrEqual(min!);
      expect(result.score).toBeLessThanOrEqual(max!);
      if (totalMin !== null) {
        expect(result.total).toBeGreaterThanOrEqual(totalMin);
        expect(result.total).toBeLessThanOrEqual(totalMax!);
      }
      if (letter) {
        expect(result.letterGrade).toBe(letter);
        expect(result.gradePoints).toBe(points[letter]);
      }
    },
  );

  it('normalizes different maxima, honors the step, and uses the configured final minimum', () => {
    const weights = components.map((component) => ({
      ...component,
      max: { midterm: 40, final: 60, coursework: 25 }[component.key],
      step: 0.25,
    }));
    expect(
      calculateAutomaticCoursework(weights, policy, 'scale', mark(36), mark(42))
        .base,
    ).toBe(25);
    expect(
      calculateAutomaticCoursework(
        weights,
        policy,
        'fallback',
        mark(0),
        mark(38.5),
      ).base,
    ).toBe(22.5);
    expect(
      calculateAutomaticCoursework(
        components,
        { ...policy, finalMinimumPercentage: 20 },
        'minimum',
        mark(24),
        mark(7),
      ),
    ).toMatchObject({ score: 18, passingBoost: 0, letterGrade: 'F' });
    const outOf120 = components.map((component) =>
      component.key === 'final' ? { ...component, max: 70 } : component,
    );
    expect(
      calculateAutomaticCoursework(
        outOf120,
        policy,
        'upgrade',
        mark(24),
        mark(29),
      ),
    ).toMatchObject({
      base: 18,
      upgrade: 1,
      score: 19,
      total: 72,
      letterGrade: 'D+',
    });
  });

  it('requires explicit approval of provisional IC and detects a changed source', () => {
    expect(
      calculateAutomaticCoursework(
        components,
        { ...policy, courseworkAutomation: { lowIc: false } },
        'ic',
        mark(5),
        mark('incomplete'),
      ),
    ).toEqual({ reason: 'ic_review' });
    const midterm = { ...mark(24)!, examType: 'midterm', rev: 2 };
    const final = { ...mark(29)!, examType: 'final', rev: 1 };
    const coursework = {
      ...mark(19)!,
      examType: 'coursework',
      courseworkCalculation: {
        fingerprint: courseworkFingerprint(components, policy, midterm, final),
      },
    };
    expect(
      hasStaleCoursework([midterm, final, coursework], components, policy),
    ).toBe(false);
    expect(
      hasStaleCoursework(
        [midterm, { ...final, rev: 2 }, coursework],
        components,
        policy,
      ),
    ).toBe(true);
  });

  it('scales approved provisional IC to the scheme and preserves the saved rule', () => {
    const scheme = components.map((component) =>
      component.key === 'coursework'
        ? { ...component, max: 25, step: 0.5 }
        : component.key === 'midterm'
          ? { ...component, max: 40 }
          : component,
    );
    const midterm = { ...mark(19)!, examType: 'midterm', rev: 1 };
    const final = { ...mark('incomplete')!, examType: 'final', rev: 1 };
    const result = calculateAutomaticCoursework(
      scheme,
      policy,
      'provisional',
      midterm,
      final,
    );
    expect(result).toMatchObject({
      total: null,
      letterGrade: 'IC',
      gradePoints: null,
      passingBoost: 0,
      upgrade: 0,
    });
    expect([9, 10]).toContain(result.score);
    const coursework = {
      ...mark(result.score!)!,
      examType: 'coursework',
      courseworkCalculation: {
        fingerprint: courseworkFingerprint(scheme, policy, midterm, final),
        lowIc: true,
      },
    };
    expect(
      hasStaleCoursework(
        [midterm, final, coursework],
        scheme,
        DEFAULT_RESULT_POLICY,
      ),
    ).toBe(false);
    expect(
      hasStaleCoursework(
        [midterm, { ...final, rev: 2 }, coursework],
        scheme,
        DEFAULT_RESULT_POLICY,
      ),
    ).toBe(true);
  });
});
