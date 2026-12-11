'use client';

import { Check, ListChecks, ListTodo } from 'lucide-react';
import {
  isQuizQuestionMark, MAX_QUIZ_QUESTION_MARKS, QUIZ_MARK_STEP, QUIZ_MARKS_ERROR,
} from '@student-portal/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { QuestionType } from '../../api';
import { QUIZ_MARKS_ERROR_AR } from './question-editor';

type QuestionMarkSettingsProps = {
  type: QuestionType;
  points: number;
  questionCount: number;
  canApply: boolean;
  locale: string;
  onChange: (points: number) => void;
  onApply: () => void;
};

export function QuestionMarkSettings({
  type, points, questionCount, canApply, locale, onChange, onApply,
}: QuestionMarkSettingsProps) {
  const label = (en: string, ar: string) => locale === 'ar' ? ar : en;
  const count = new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en').format(questionCount);
  const inputId = `builder-mark-default-${type}`;
  const markValid = isQuizQuestionMark(points);
  const Icon = type === 'mcq' ? ListChecks : ListTodo;

  return (
    <section aria-labelledby={`${inputId}-type`} className="grid min-w-0 content-start gap-3 rounded-xl border border-border bg-background/40 p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h3 id={`${inputId}-type`} className="flex items-center gap-2 text-sm font-semibold">
          <Icon className="size-4 text-primary" aria-hidden="true" />
          {type === 'mcq' ? label('Multiple choice', 'اختيار من متعدد') : label('True or false', 'صح أم خطأ')}
        </h3>
        <span className="text-xs text-muted-foreground">{label(`Questions: ${count}`, `عدد الأسئلة ${count}`)}</span>
      </div>
      <div className="space-y-1.5">
        <label htmlFor={inputId} className="text-sm font-medium">
          {label('Marks per question', 'الدرجة لكل سؤال')}
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Input id={inputId} type="number" min={QUIZ_MARK_STEP} max={MAX_QUIZ_QUESTION_MARKS}
            step={QUIZ_MARK_STEP} dir="ltr" value={points || ''} className="w-24"
            aria-invalid={!markValid} aria-describedby={`${inputId}-note`}
            onChange={(event) => onChange(Number(event.target.value))} />
          <Button type="button" variant="outline" disabled={!markValid || !canApply} onClick={onApply}>
            <Check className="text-primary" aria-hidden="true" />
            {label('Apply mark', 'تطبيق الدرجة')}
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[
            { value: 0.25, name: label('Quarter mark', 'ربع درجة') },
            { value: 0.5, name: label('Half mark', 'نصف درجة') },
            { value: 1, name: label('One mark', 'درجة واحدة') },
          ].map(({ value, name }) => (
            <Button key={value} type="button" size="sm" variant={points === value ? 'secondary' : 'ghost'}
              aria-pressed={points === value} onClick={() => onChange(value)}>{name}</Button>
          ))}
        </div>
        <p id={`${inputId}-note`} className={`text-xs ${markValid ? 'text-muted-foreground' : 'text-destructive'}`}>
          {markValid
            ? label('Applies to this type only. New manual questions use this mark.', 'التطبيق على النوع ده فقط، والأسئلة اليدوية الجديدة بتبدأ بالدرجة دي.')
            : label(QUIZ_MARKS_ERROR, QUIZ_MARKS_ERROR_AR)}
        </p>
      </div>
    </section>
  );
}
