import { QuizBuilder } from '@/features/quizzes/components/builder/quiz-builder';

export default async function NewQuizPage({ searchParams }: {
  searchParams: Promise<{ courseId?: string | string[] }>;
}) {
  const { courseId } = await searchParams;
  return <QuizBuilder initialCourseId={typeof courseId === 'string' ? courseId : undefined} />;
}
