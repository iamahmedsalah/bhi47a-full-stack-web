import { markUnits } from './quiz-randomization.policy';
import type { Quiz, QuizQuestion } from './schemas/quiz.schema';

export function gradeQuiz(
  quiz: Pick<Quiz, 'presentationVersion' | 'totalMarks' | 'passingMarks'>,
  questions: QuizQuestion[],
  selections: ReadonlyMap<string, number>,
  hasAssignment: boolean,
) {
  const v2 = quiz.presentationVersion === 2;
  let earned = 0;
  let possible = 0;
  const answers = questions.map((question) => {
    const selection = selections.get(question.id);
    const isCorrect =
      selection !== undefined &&
      Number(selection) === Number(question.correctOptionIndex);
    const value = v2 ? markUnits(question.points) : question.points || 1;
    const awarded = isCorrect ? value : 0;
    earned += awarded;
    possible += v2 ? value : question.points;
    return {
      questionId: question.id,
      selectedOptionIndex: selection ?? -1,
      isCorrect,
      pointsAwarded: v2 ? awarded / 4 : awarded,
    };
  });
  if (v2) {
    return {
      answers,
      score: earned / 4,
      totalMarks: possible / 4,
      percentage: possible ? Math.round((10000 * earned) / possible) / 100 : 0,
      isPassed: possible > 0 && 2 * earned >= possible,
    };
  }
  const totalMarks = (hasAssignment ? possible : quiz.totalMarks) || 1;
  const passingMarks = hasAssignment
    ? Math.max(1, Math.round(totalMarks * 0.5))
    : quiz.passingMarks || Math.round(totalMarks * 0.5);
  return {
    answers,
    score: earned,
    totalMarks,
    percentage: Math.round((earned / totalMarks) * 100),
    isPassed: earned >= passingMarks,
  };
}
