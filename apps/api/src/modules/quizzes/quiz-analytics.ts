import type { QuizQuestion, QuestionType } from './schemas/quiz.schema';
import type { SubmittedAnswer } from './schemas/quiz-submission.schema';

interface AnalyticsSubmission {
  score: number;
  percentage: number;
  isPassed: boolean;
  answers?: SubmittedAnswer[];
  assignedQuestions?: QuizQuestion[];
}

const percentage = (part: number, total: number) =>
  total ? Math.round((10000 * part) / total) / 100 : 0;

export async function analyzeQuiz(
  quizQuestions: QuizQuestion[],
  submissions:
    Iterable<AnalyticsSubmission> | AsyncIterable<AnalyticsSubmission>,
  eligibleStudents?: number,
  useGradedQuestionIds = false,
) {
  const scores: number[] = [];
  let passed = 0;
  const distribution = [0, 50, 65, 75, 85].map((min) => ({ min, count: 0 }));
  const questionsById = new Map(
    quizQuestions.map((question) => [question.id, question]),
  );
  const questionStats = new Map(
    quizQuestions.map(({ id, text, type, points }) => [
      id,
      {
        id,
        text,
        type,
        points,
        assigned: 0,
        correct: 0,
        incorrect: 0,
        unanswered: 0,
      },
    ]),
  );
  const sectionTotals = {
    mcq: { awarded: 0, possible: 0 },
    true_false: { awarded: 0, possible: 0 },
  };
  for await (const submission of submissions) {
    scores.push(submission.score);
    if (submission.isPassed) passed += 1;
    const band = distribution.findLast(
      (item) => submission.percentage >= item.min,
    );
    if (band) band.count += 1;
    const answers = new Map(
      submission.answers?.map((answer) => [answer.questionId, answer]),
    );
    const assignedQuestions =
      submission.assignedQuestions ??
      (useGradedQuestionIds
        ? [...answers.keys()].flatMap((id) => {
            const question = questionsById.get(id);
            return question ? [question] : [];
          })
        : quizQuestions);
    for (const question of assignedQuestions) {
      let stats = questionStats.get(question.id);
      if (!stats) {
        stats = {
          id: question.id,
          text: question.text,
          type: question.type,
          points: question.points,
          assigned: 0,
          correct: 0,
          incorrect: 0,
          unanswered: 0,
        };
        questionStats.set(question.id, stats);
      }
      const answer = answers.get(question.id);
      stats.assigned += 1;
      if (answer?.isCorrect) stats.correct += 1;
      else if (answer && answer.selectedOptionIndex >= 0) stats.incorrect += 1;
      else stats.unanswered += 1;
      sectionTotals[question.type].possible += question.points;
      sectionTotals[question.type].awarded += answer?.pointsAwarded ?? 0;
    }
  }
  scores.sort((a, b) => a - b);
  const total = scores.length;
  const middle = Math.floor(total / 2);
  const questions = [...questionStats.values()].map((stats) => ({
    ...stats,
    accuracy: percentage(stats.correct, stats.assigned),
  }));
  const sections = (Object.keys(sectionTotals) as QuestionType[]).map(
    (type) => ({
      type,
      averagePercentage: percentage(
        sectionTotals[type].awarded,
        sectionTotals[type].possible,
      ),
      averageScore: total ? sectionTotals[type].awarded / total : 0,
      averagePossible: total ? sectionTotals[type].possible / total : 0,
    }),
  );
  return {
    total,
    eligibleStudents,
    passed,
    failed: total - passed,
    participationRate:
      eligibleStudents && total <= eligibleStudents
        ? percentage(total, eligibleStudents)
        : undefined,
    averageScore: total
      ? scores.reduce((sum, score) => sum + score, 0) / total
      : 0,
    minScore: scores[0] ?? 0,
    maxScore: scores.at(-1) ?? 0,
    medianScore: !total
      ? 0
      : total % 2
        ? scores[middle]
        : (scores[middle - 1] + scores[middle]) / 2,
    passRate: percentage(passed, total),
    failRate: percentage(total - passed, total),
    distribution,
    sections,
    questions,
  };
}

export type QuizAnalytics = Awaited<ReturnType<typeof analyzeQuiz>>;
