'use client';

import { useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api';
import { bankImagePath, uploadQuizImage, type QuizQuestion } from '../../api';
import { ProtectedQuestionImage } from '../protected-question-image';

export const MARKS = [1, 0.5, 0.25] as const;

export function emptyQuestion(type: QuizQuestion['type'], id: string, isAr: boolean): QuizQuestion {
  return {
    id, type, text: '', points: 1, correctOptionIndex: -1, source: 'manual',
    options: type === 'mcq' ? ['', '', '', ''] : isAr ? ['صح', 'خطأ'] : ['True', 'False'],
  };
}

export function invalidQuestion(question: QuizQuestion) {
  return !question.text.trim() || question.options.some((option) => !option.trim())
    || new Set(question.options.map((option) => option.normalize('NFKC').trim().toLowerCase())).size !== question.options.length
    || !question.options[question.correctOptionIndex]
    || !MARKS.some((mark) => mark === question.points);
}

export function QuestionEditor({
  question, courseId, isAr, onChange, onUploading,
}: {
  question: QuizQuestion;
  courseId: string;
  isAr: boolean;
  onChange: (question: QuizQuestion) => void;
  onUploading?: (uploading: boolean) => void;
}) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const currentQuestion = useRef(question);
  const change = (values: Partial<QuizQuestion>) => {
    const next = { ...question, ...values };
    currentQuestion.current = next;
    onChange(next);
  };
  const upload = async (file: File) => {
    currentQuestion.current = question;
    setError('');
    setProgress(0);
    onUploading?.(true);
    try {
      const imageId = await uploadQuizImage(courseId, file, setProgress);
      onChange({ ...currentQuestion.current, imageId });
    } catch (cause) {
      setError(getApiErrorMessage(cause));
    } finally {
      setProgress(null);
      onUploading?.(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };
  return (
    <div className="space-y-4">
      <div className="space-y-1.5 text-sm font-medium">
        <label htmlFor={`question-text-${question.id}`}>{isAr ? 'نص السؤال' : 'Question text'}</label>
        <Textarea id={`question-text-${question.id}`} value={question.text} maxLength={4000} onChange={(event) => change({ text: event.target.value })} />
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">{isAr ? 'الاختيارات والإجابة الصحيحة' : 'Options and correct answer'}</legend>
        {question.options.map((option, index) => (
          <div key={index} className="flex items-center gap-2">
            <input
              type="radio"
              name={`correct-${question.id}`}
              aria-label={isAr ? `الاختيار الصحيح ${index + 1}` : `Correct option ${index + 1}`}
              checked={question.correctOptionIndex === index}
              onChange={() => change({ correctOptionIndex: index })}
              className="size-4 shrink-0 accent-primary"
            />
            <Input
              aria-label={isAr ? `الاختيار ${index + 1}` : `Option ${index + 1}`}
              maxLength={1000}
              value={option}
              onChange={(event) => change({ options: question.options.map((item, i) => i === index ? event.target.value : item) })}
            />
          </div>
        ))}
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">{isAr ? 'درجة السؤال' : 'Question marks'}</legend>
        <div className="flex flex-wrap gap-2" dir="ltr">
          {MARKS.map((points) => (
            <Button key={points} type="button" size="sm" aria-pressed={question.points === points}
              variant={question.points === points ? 'default' : 'outline'} onClick={() => change({ points })}>
              {points}
            </Button>
          ))}
        </div>
      </fieldset>
      <label className="block space-y-1.5 text-sm font-medium">
        <span>{isAr ? 'الشرح بعد إتاحة المراجعة' : 'Explanation shown in review'}</span>
        <Textarea value={question.explanation ?? ''} maxLength={4000} onChange={(event) => change({ explanation: event.target.value })} />
      </label>
      {question.type === 'mcq' && (
        <div className="space-y-2">
          {question.imageId && (
            <ProtectedQuestionImage path={bankImagePath(courseId, question.imageId)} isAr={isAr} />
          )}
          <div className="flex flex-wrap gap-2">
            <input ref={fileInput} type="file" hidden accept="image/jpeg,image/png,image/webp"
              onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file); }} />
            <Button type="button" variant="outline" disabled={!courseId || progress !== null} onClick={() => fileInput.current?.click()}>
              <ImagePlus className="size-4" aria-hidden />
              {question.imageId ? (isAr ? 'استبدال الصورة' : 'Replace image') : (isAr ? 'إضافة صورة' : 'Add image')}
            </Button>
            {question.imageId && (
              <Button type="button" variant="ghost" disabled={progress !== null} onClick={() => change({ imageId: undefined })}>
                <X className="size-4" aria-hidden />{isAr ? 'إزالة الصورة' : 'Remove image'}
              </Button>
            )}
          </div>
          {progress !== null && <progress className="w-full" aria-label={isAr ? 'رفع الصورة' : 'Uploading image'} max={100} value={progress} />}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
      )}
    </div>
  );
}
