export const GRADE_STATUSES = {
  PRESENT: 'present',
  ABSENT: 'absent',
  BANNED: 'banned',
  /** Absent with an accepted excuse: deferred, neither zero nor fail. */
  EXCUSED: 'excused',
  /** Result withheld from display (financial/administrative reasons). */
  WITHHELD: 'withheld',
  /** Deferred / incomplete until the student completes the component. */
  INCOMPLETE: 'incomplete',
} as const;

/** Withdrawn is a published enrollment outcome, not an editable grade record. */
export type GradeStatus =
  | (typeof GRADE_STATUSES)[keyof typeof GRADE_STATUSES]
  | 'withdrawn';

export const GRADE_STATUS_VALUES: GradeStatus[] = Object.values(GRADE_STATUSES);

export const WITHDRAWAL_KINDS = ['standard', 'military'] as const;
export type WithdrawalKind = (typeof WITHDRAWAL_KINDS)[number];
export type WithdrawalCode = 'W' | 'MW';

export function withdrawalCode(kind?: WithdrawalKind): WithdrawalCode {
  return kind === 'military' ? 'MW' : 'W';
}
