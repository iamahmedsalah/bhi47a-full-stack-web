import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { QuizAnalytics } from '../api';

export function QuizSectionAnalytics({ analytics, isAr }: { analytics: QuizAnalytics; isAr: boolean }) {
  const text = (en: string, ar: string) => isAr ? ar : en;
  const number = new Intl.NumberFormat(isAr ? 'ar-EG' : 'en-GB', { maximumFractionDigits: 2 });
  const percent = new Intl.NumberFormat(isAr ? 'ar-EG' : 'en-GB', { style: 'percent', maximumFractionDigits: 2 });
  const sections = analytics.sections.map((section) => ({
    ...section,
    label: section.type === 'mcq' ? text('Multiple choice', 'اختيار من متعدد') : text('True or false', 'صح أم خطأ'),
    color: section.type === 'mcq' ? 'var(--primary)' : 'var(--color-violet-500, #8b5cf6)',
  }));
  return <div className="space-y-4">
    <section aria-label={text('Performance by section', 'الأداء حسب القسم')} className="min-w-0 space-y-3 rounded-xl border border-border bg-card/60 p-4">
      <h3 className="text-sm font-semibold">{text('Performance by section', 'الأداء حسب القسم')}</h3>
      <div dir="ltr" className="h-52 min-w-0 w-full sm:h-60">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <BarChart data={sections} margin={{ top: 12, right: 8, left: 0, bottom: 6 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4" />
            <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} width={44} axisLine={false} tickLine={false}
              tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} tickFormatter={(value: number) => percent.format(value / 100)} />
            <XAxis dataKey="label" reversed={isAr} interval={0} axisLine={false} tickLine={false}
              tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} />
            <Tooltip cursor={{ fill: 'var(--muted)', opacity: 0.45 }}
              contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, color: 'var(--foreground)', fontSize: 12 }}
              itemStyle={{ color: 'var(--foreground)' }} formatter={(value) => percent.format(Number(value) / 100)} />
            <Bar dataKey="averagePercentage" name={text('Average score percentage', 'متوسط نسبة الدرجات')}
              radius={[7, 7, 0, 0]} maxBarSize={64} isAnimationActive={false}>
              {sections.map((section) => <Cell key={section.type} fill={section.color} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <dl className="grid grid-cols-2 gap-2 text-xs">
        {sections.map((section) => <div key={section.type} className="rounded-lg border border-border px-3 py-2">
          <dt className="flex items-center gap-2 font-medium"><span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: section.color }} />{section.label}</dt>
          <dd className="mt-1 text-muted-foreground">{section.averagePossible > 0
            ? <bdi>{number.format(section.averageScore)} / {number.format(section.averagePossible)} · {percent.format(section.averagePercentage / 100)}</bdi>
            : '—'}</dd>
        </div>)}
      </dl>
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
