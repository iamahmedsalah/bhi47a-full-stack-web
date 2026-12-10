import { redirect } from 'next/navigation';

export default async function EditQuizPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  redirect(`/${locale}/admin/quizzes?edit=${encodeURIComponent(id)}`);
}
