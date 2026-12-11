'use client';

import { useState } from 'react';
import { BarChart3, ChevronDown } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { QuestionType, QuizAnalytics } from '../api';

const PAGE_SIZE = 6;
const OUTCOMES = [
  { count: 'correct', share: 'correctShare', en: 'Correct', ar: 'صحيح', color: '#10b981' },
  { count: 'incorrect', share: 'incorrectShare', en: 'Incorrect', ar: 'خطأ', color: 'var(--color-rose-500)' },
  { count: 'unanswered', share: 'unansweredShare', en: 'Unanswered', ar: 'بلا إجابة', color: 'var(--color-slate-400)' },
] as const;

const share = (count: number, assigned: number) => assigned ? (count / assigned) * 100 : null;

export function QuizQuestionAnalytics({ questions, isAr }: { questions: QuizAnalytics['questions']; isAr: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const [type, setType] = useState<'all' | QuestionType>('all');
  const [page, setPage] = useState(1);
  const text = (en: string, ar: string) => isAr ? ar : en;
  const locale = isAr ? 'ar-EG' : 'en-GB';
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
  const filtered = questions.map((question, index) => ({ ...question, number: index + 1 }))
    .filter((question) => type === 'all' || question.type === type);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const rows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE).map((question) => ({
    ...question,
    label: `${text('Q', 'س')}${number.format(question.number)}`,
    correctShare: share(question.correct, question.assigned),
    incorrectShare: share(question.incorrect, question.assigned),
    unansweredShare: share(question.unanswered, question.assigned),
  }));

  return <details className="group min-w-0 rounded-xl border border-border bg-card/60" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
      <BarChart3 aria-hidden="true" className="size-4 text-primary" />{text('Question analysis', 'تحليل الأسئلة')}
      <ChevronDown aria-hidden="true" className="ms-auto size-4 text-muted-foreground motion-safe:transition-transform group-open:rotate-180" />
    </summary>
    {expanded && <div className="space-y-4 border-t border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">{text('Percentages are based on the submissions that received each question.', 'النسب محسوبة من تسليمات الطلاب اللي استلموا كل سؤال.')}</p>
        <div className="w-full sm:w-auto sm:min-w-44">
          <Select value={type} onValueChange={(value) => { setType(value as typeof type); setPage(1); }}>
            <SelectTrigger aria-label={text('Filter question analysis', 'فلترة تحليل الأسئلة')}><SelectValue /></SelectTrigger>
            <SelectContent dir={isAr ? 'rtl' : 'ltr'}>
              <SelectItem value="all">{text('All types', 'كل الأنواع')}</SelectItem>
              <SelectItem value="mcq">{text('Multiple choice', 'اختيار من متعدد')}</SelectItem>
              <SelectItem value="true_false">{text('True or false', 'صح أم خطأ')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      {rows.some((row) => row.assigned > 0) && <>
        <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
          {OUTCOMES.map(({ count, en, ar, color }) => <li key={count} className="flex items-center gap-1.5">
            <span className="size-2.5 shrink-0 rounded-sm" aria-hidden="true" style={{ backgroundColor: color }} />{text(en, ar)}
          </li>)}
        </ul>
        <div dir="ltr" className="min-w-0" style={{ height: rows.length * 38 + 35 }} aria-hidden="true">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 24, bottom: 0, left: 2 }} accessibilityLayer={false}>
              <CartesianGrid horizontal={false} stroke="var(--border)" strokeDasharray="4 4" />
              <XAxis type="number" domain={[0, 100]} reversed={isAr} ticks={[0, 25, 50, 75, 100]} axisLine={false} tickLine={false}
                tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} tickFormatter={(value: number) => percent.format(value / 100)} />
              <YAxis type="category" dataKey="label" orientation={isAr ? 'right' : 'left'} width={42} interval={0} axisLine={false} tickLine={false}
                tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} />
              <Tooltip cursor={{ fill: 'var(--muted)', opacity: 0.3 }} wrapperStyle={{ direction: isAr ? 'rtl' : 'ltr' }}
                contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, color: 'var(--foreground)', fontSize: 12 }}
                itemStyle={{ color: 'var(--foreground)' }} labelStyle={{ color: 'var(--foreground)' }}
                formatter={(value) => percent.format(Number(value) / 100)} />
              {OUTCOMES.map(({ share, en, ar, color }) => <Bar key={share} dataKey={share} name={text(en, ar)} fill={color}
                stackId="answers" barSize={20} isAnimationActive={false} />)}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </>}
      {rows.length ? <ol className="divide-y divide-border rounded-xl border border-border">
        {rows.map((row) => <li key={row.id} className="flex min-w-0 items-start gap-2.5 px-3 py-2.5">
          <bdi className="shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">{row.label}</bdi>
          <div className="min-w-0 space-y-1 text-sm">
            <p className="font-medium [overflow-wrap:anywhere]"><bdi>{row.text}</bdi></p>
            <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
              <bdi>{row.type === 'mcq' ? 'MCQ' : 'TF'}</bdi>
              <span><bdi>{number.format(row.points)}</bdi> {text('pts', 'درجة')}</span>
              {row.assigned > 0 ? <span>{text('Received by', 'استلموا السؤال')} <bdi className="font-semibold text-foreground">{number.format(row.assigned)}</bdi></span>
                : <span>{text('Not assigned to any student in these submissions', 'لم يُسند لأي طالب في التسليمات دي')}</span>}
            </p>
            {row.assigned > 0 && <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {OUTCOMES.map(({ count, share, en, ar, color }) => <li key={count} className="flex items-center gap-1.5">
                <span className="size-2 shrink-0 rounded-sm" aria-hidden="true" style={{ backgroundColor: color }} />
                {text(en, ar)} <bdi className="font-semibold text-foreground">{number.format(row[count])} ({percent.format((row[share] ?? 0) / 100)})</bdi>
              </li>)}
            </ul>}
          </div>
        </li>)}
      </ol> : <p className="py-4 text-center text-sm text-muted-foreground">{text('No questions to analyze for this type.', 'مفيش أسئلة من النوع ده للتحليل.')}</p>}
      {pages > 1 && <div className="flex flex-wrap items-center justify-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>{text('Previous', 'السابق')}</Button>
        <bdi dir="ltr" className="text-xs tabular-nums text-muted-foreground">{number.format(currentPage)} / {number.format(pages)}</bdi>
        <Button type="button" variant="outline" size="sm" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>{text('Next', 'التالي')}</Button>
      </div>}
    </div>}
  </details>;
}
