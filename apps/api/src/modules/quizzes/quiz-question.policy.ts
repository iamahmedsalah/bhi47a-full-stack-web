import { createHash } from 'node:crypto';
import { isQuizQuestionMark, QUIZ_MARKS_ERROR } from '@student-portal/shared';
import type { QuizQuestion } from './schemas/quiz.schema';

type QuestionContent = Omit<QuizQuestion, 'id'>;

export function normalizeQuestionText(text: string): string {
  return text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

export function questionContentHash(
  question: QuestionContent,
  fingerprints: ReadonlyMap<string, string> = new Map(),
): string {
  const imageIdentity = (id: string) => fingerprints.get(id) ?? id;
  const options = question.options.map(normalizeQuestionText);
  const optionImages = new Map(
    question.optionImages?.map(({ optionIndex, imageId }) => [
      optionIndex,
      imageIdentity(imageId),
    ]),
  );
  const content = optionImages.size
    ? options
        .map(
          (option, index) => [option, optionImages.get(index) ?? null] as const,
        )
        .toSorted((left, right) => {
          const a = JSON.stringify(left);
          const b = JSON.stringify(right);
          return a < b ? -1 : a > b ? 1 : 0;
        })
    : question.type === 'mcq'
      ? options.toSorted()
      : options;
  return createHash('sha256')
    .update(
      JSON.stringify([
        question.type,
        normalizeQuestionText(question.text),
        optionImages.size
          ? [
              options[question.correctOptionIndex],
              optionImages.get(question.correctOptionIndex) ?? null,
            ]
          : options[question.correctOptionIndex],
        content,
        question.imageId ? imageIdentity(question.imageId) : null,
      ]),
    )
    .digest('hex');
}

export function questionImageIds(question: QuestionContent): string[] {
  return [
    ...(question.imageId ? [question.imageId] : []),
    ...(question.optionImages ?? []).map(({ imageId }) => imageId),
  ];
}

export function questionImagePlacementError(
  question: QuestionContent,
): string | undefined {
  if (questionImageIds(question).length && question.type !== 'mcq') {
    return 'Images are only allowed for multiple-choice questions';
  }
  const indices = (question.optionImages ?? []).map(
    ({ optionIndex }) => optionIndex,
  );
  if (
    new Set(indices).size !== indices.length ||
    indices.some(
      (index) =>
        !Number.isInteger(index) ||
        index < 0 ||
        index >= 4 ||
        index >= question.options.length,
    )
  ) {
    return 'Each option image needs a different existing option';
  }
}

export function questionValidationError(
  question: QuestionContent,
): string | undefined {
  if (!question.text.trim() || question.text.length > 4000) {
    return 'Enter question text (up to 4000 characters)';
  }
  if (!isQuizQuestionMark(question.points)) {
    return QUIZ_MARKS_ERROR;
  }
  const options = question.options.map(normalizeQuestionText);
  const validCount =
    question.type === 'mcq'
      ? options.length >= 2 && options.length <= 4
      : options.length === 2;
  if (
    !validCount ||
    options.some((option) => !option || option.length > 1000) ||
    new Set(options).size !== options.length
  ) {
    return question.type === 'mcq'
      ? 'Enter 2 to 4 distinct answer options'
      : 'Enter 2 distinct answer options';
  }
  if (
    !Number.isInteger(question.correctOptionIndex) ||
    !options[question.correctOptionIndex]
  ) {
    return 'Select the correct answer';
  }
  return questionImagePlacementError(question);
}
