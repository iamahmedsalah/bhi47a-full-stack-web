import { QuizBuilder } from '@/features/quizzes/components/builder/quiz-builder';

export default async function EditQuizPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <QuizBuilder quizId={id} />;
}
