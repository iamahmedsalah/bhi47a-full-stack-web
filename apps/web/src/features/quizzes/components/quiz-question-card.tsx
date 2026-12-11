'use client';

import { Check } from 'lucide-react';
import type { QuizQuestion } from '../api';
import { bankImagePath } from '../api';
import { localizedTrueFalse, quizOptionLetter } from '../quiz-options';
import { ProtectedQuestionImage } from './protected-question-image';

type QuestionCardProps = {
  question: Pick<QuizQuestion, 'type' | 'text' | 'points' | 'options'>;
  number?: string;
  isAr: boolean;
  imagePath?: string;
  optionImagePath?: (index: number) => string | undefined;
  correctOptionIndex?: number;
  selectedOptionIndex?: number;
  onSelectOption?: (index: number) => void;
};

export function QuizQuestionCard({
  question, number, isAr, imagePath, optionImagePath, correctOptionIndex, selectedOptionIndex, onSelectOption,
}: QuestionCardProps) {
  return <div className="space-y-3 rounded-xl border border-border/70 bg-card/60 p-4">
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-2">
        {number && <bdi className="flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 px-1 text-xs font-bold text-primary">{number}</bdi>}
        <p className="break-words text-sm font-bold leading-snug">{question.text || (isAr ? 'سؤال بدون عنوان' : 'Untitled question')}</p>
      </div>
      <span className="shrink-0 text-xs text-muted-foreground">{question.points} {isAr ? 'درجة' : 'pts'}</span>
    </div>
    {imagePath && <ProtectedQuestionImage path={imagePath} isAr={isAr} />}
    <div className="grid gap-2 sm:grid-cols-2">
      {question.options.map((option, index) => {
        const isCorrect = correctOptionIndex === index;
        const isSelected = selectedOptionIndex === index;
        const image = optionImagePath?.(index);
        const content = <>
          <span className={`flex size-5 shrink-0 items-center justify-center rounded-full border ${isCorrect || isSelected ? 'border-current' : 'border-muted-foreground/60'}`} aria-hidden="true">
            {(isCorrect || isSelected) && <Check className="size-3.5" />}
          </span>
          {question.type === 'mcq' && <bdi aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-md bg-background/65 text-xs font-bold text-foreground">{quizOptionLetter(index, isAr)}</bdi>}
          <span className="min-w-0 break-words">{(question.type === 'mcq' ? option : localizedTrueFalse(option, isAr)) || '—'}</span>
          {isCorrect && <span className="sr-only">{isAr ? 'الإجابة الصحيحة' : 'Correct answer'}</span>}
        </>;
        const rowClass = 'flex min-h-11 w-full items-center gap-2.5 p-3 text-start text-sm';
        return <div key={index} className={`min-w-0 overflow-hidden rounded-xl border ${isCorrect
          ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
          : isSelected ? 'border-primary bg-primary/10 text-primary' : 'border-border/60 bg-secondary/30'}`}>
          {onSelectOption
            ? <button type="button" className={`${rowClass} cursor-pointer hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary`}
              aria-pressed={isSelected} onClick={() => onSelectOption(index)}>{content}</button>
            : <div className={rowClass}>{content}</div>}
          {image && <div className="px-3 pb-3">
            <ProtectedQuestionImage path={image} isAr={isAr} alt={isAr ? `صورة الاختيار ${index + 1}` : `Option ${index + 1} image`} compact />
          </div>}
        </div>;
      })}
    </div>
  </div>;
}

export function AuthorQuizQuestionCard({ question, courseId, number, isAr }: {
  question: QuizQuestion; courseId: string; number?: string; isAr: boolean;
}) {
  return <QuizQuestionCard question={question} number={number} isAr={isAr} correctOptionIndex={question.correctOptionIndex}
    imagePath={courseId && question.imageId ? bankImagePath(courseId, question.imageId) : undefined}
    optionImagePath={(index) => {
      const imageId = question.optionImages?.find((image) => image.optionIndex === index)?.imageId;
      return courseId && imageId ? bankImagePath(courseId, imageId) : undefined;
    }} />;
}
