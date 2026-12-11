export const QUIZ_MARK_STEP = 0.25;
export const MAX_QUIZ_QUESTION_MARKS = 5;
export const QUIZ_QUESTION_MARKS = Array.from(
  { length: MAX_QUIZ_QUESTION_MARKS / QUIZ_MARK_STEP },
  (_, index) => (index + 1) * QUIZ_MARK_STEP,
);

export const QUIZ_MARKS_ERROR = 'Question marks must be between 0.25 and 5 in steps of 0.25';

export type QuizQuestionMarkDefaults = { mcq: number; true_false: number };

export function isQuizQuestionMark(value: number): boolean {
  return QUIZ_QUESTION_MARKS.includes(value);
}
