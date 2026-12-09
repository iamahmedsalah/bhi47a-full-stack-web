import { createHash } from 'node:crypto';
import type { QuizQuestion } from './schemas/quiz.schema';

type QuestionContent = Omit<QuizQuestion, 'id'>;

function normalizeText(text: string): string {
  return text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

export function questionContentHash(question: QuestionContent): string {
  const options = question.options.map(normalizeText);
  return createHash('sha256')
    .update(
      JSON.stringify([
        question.type,
        normalizeText(question.text),
        options[question.correctOptionIndex],
        question.type === 'mcq' ? options.toSorted() : options,
        question.imageId ?? null,
      ]),
    )
    .digest('hex');
}

export function questionValidationError(
  question: QuestionContent,
): string | undefined {
  if (!question.text.trim() || question.text.length > 4000) {
    return 'Enter question text (up to 4000 characters)';
  }
  if (![1, 0.5, 0.25].includes(question.points)) {
    return 'Question marks must be 1, 0.5 or 0.25';
  }
  const options = question.options.map(normalizeText);
  const expectedCount = question.type === 'mcq' ? 4 : 2;
  if (
    options.length !== expectedCount ||
    options.some((option) => !option || option.length > 1000) ||
    new Set(options).size !== options.length
  ) {
    return `Enter ${expectedCount} distinct answer options`;
  }
  if (
    !Number.isInteger(question.correctOptionIndex) ||
    !options[question.correctOptionIndex]
  ) {
    return 'Select the correct answer';
  }
  if (question.imageId && question.type !== 'mcq') {
    return 'Images are only allowed for multiple-choice questions';
  }
}
