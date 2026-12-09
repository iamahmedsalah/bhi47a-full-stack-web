import type { QuizAnalytics } from '../api';

export function QuizSectionAnalytics({ analytics, isAr }: { analytics: QuizAnalytics; isAr: boolean }) {
  const text = (en: string, ar: string) => isAr ? ar : en;
  const number = new Intl.NumberFormat(isAr ? 'ar-EG' : 'en-GB', { maximumFractionDigits: 2 });
  return <div className="space-y-4">
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {([
        [text('Median score', 'وسيط الدرجات'), number.format(analytics.medianScore)],
        [text('Fail rate', 'نسبة الرسوب'), `${number.format(analytics.failRate)}%`],
        [text('Eligible students', 'الطلاب المؤهلون'), analytics.eligibleStudents ?? '—'],
        [text('Participation rate', 'نسبة المشاركة'), analytics.participationRate === undefined ? '—' : `${number.format(analytics.participationRate)}%`],
      ] as const).map(([label, value]) => <div key={label} className="rounded-xl border border-border bg-card p-3">
        <dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
      </div>)}
    </dl>
    <section className="space-y-3 rounded-xl border border-border p-4">
      <h3 className="text-sm font-semibold">{text('Performance by section', 'الأداء حسب القسم')}</h3>
      {analytics.sections.map((section) => {
        const label = section.type === 'mcq' ? text('Multiple choice', 'اختيار من متعدد') : text('True or false', 'صح أم خطأ');
        return <div key={section.type} className="space-y-1">
          <div className="flex justify-between gap-2 text-xs">
            <label htmlFor={`quiz-performance-${section.type}`}>{label}</label>
            <span dir="ltr">{number.format(section.averageScore)} / {number.format(section.averagePossible)} · {number.format(section.averagePercentage)}%</span>
          </div>
          <progress id={`quiz-performance-${section.type}`} className="h-2 w-full accent-primary" value={section.averagePercentage} max={100} />
        </div>;
      })}
    </section>
    <details className="rounded-xl border border-border p-4">
      <summary className="cursor-pointer text-sm font-semibold">{text('Question analysis', 'تحليل الأسئلة')}</summary>
      <ul className="mt-3 max-h-80 divide-y divide-border overflow-y-auto">
        {analytics.questions.map((question) => <li key={question.id} className="space-y-1 py-2 text-sm">
          <p>{question.text}</p>
          <p className="text-xs text-muted-foreground">
            {question.type === 'mcq' ? text('MCQ', 'اختيار من متعدد') : text('True or false', 'صح أم خطأ')} · {question.points} {text('marks', 'درجة')} ·
            {' '}{question.assigned} {text('assigned', 'استلموا السؤال')} · {question.correct} {text('correct', 'صحيح')} ·
            {' '}{question.incorrect} {text('incorrect', 'خطأ')} · {question.unanswered} {text('unanswered', 'بلا إجابة')} ·
            {' '}{question.assigned ? `${number.format(question.accuracy)}% ${text('accuracy', 'دقة')}` : '—'}
          </p>
        </li>)}
      </ul>
    </details>
  </div>;
}
