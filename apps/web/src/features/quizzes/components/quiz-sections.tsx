import type { ReactNode } from 'react';
import type { QuestionType } from '../api';

export function QuizSections<T extends { id: string; type?: string; points?: number }>({
  questions, version, isAr, renderQuestion,
}: {
  questions: T[]; version?: 2; isAr: boolean;
  renderQuestion: (question: T, index: number, displayNumber: string) => ReactNode;
}) {
  if (version !== 2) return questions.map((question, index) => renderQuestion(question, index, String(index + 1)));
  const sections: Array<{ type: QuestionType; title: string }> = [
    { type: 'mcq', title: isAr ? 'السؤال الأول — اختر الإجابة الصحيحة' : 'Question 1 — Choose the Correct Answer' },
    { type: 'true_false', title: isAr ? 'السؤال الثاني — صح أم خطأ' : 'Question 2 — True or False' },
  ];
  return sections.map(({ type, title }, sectionIndex) => {
    const group = questions.filter((question) => question.type === type);
    if (!group.length) return null;
    const marks = group.reduce((sum, question) => sum + (question.points ?? 0), 0);
    return <section key={type} className="space-y-3" aria-label={title}>
      <div className="rounded-xl border border-border bg-muted/45 px-4 py-3">
        <h3 className="font-semibold">{title}</h3>
        <p className="text-xs text-muted-foreground">
          {group.length} {isAr ? 'أسئلة' : 'questions'} · {marks} {isAr ? 'درجة' : 'marks'}
        </p>
      </div>
      {group.map((question, index) => renderQuestion(question, index, `${sectionIndex + 1}.${index + 1}`))}
    </section>;
  });
}
