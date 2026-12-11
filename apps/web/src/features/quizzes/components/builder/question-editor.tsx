'use client';

import { useRef, useState } from 'react';
import { ImagePlus, Plus, UploadCloud, X } from 'lucide-react';
import { isQuizQuestionMark, MAX_QUIZ_IMAGE_BYTES, MAX_QUIZ_QUESTION_MARKS, QUIZ_IMAGE_EXTENSIONS, QUIZ_IMAGE_MIME_TYPES, QUIZ_MARK_STEP, QUIZ_MARKS_ERROR } from '@student-portal/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api';
import { bankImagePath, uploadQuizImage, type QuizQuestion } from '../../api';
import { quizOptionLetter } from '../../quiz-options';
import { CorrectAnswerRadio } from '../correct-answer-radio';
import { ProtectedQuestionImage } from '../protected-question-image';
import { QuizRetryState } from '../quiz-retry-state';
import { QUIZ_DISMISS_CLASS } from '../quiz-action-styles';

export const QUIZ_MARKS_ERROR_AR = 'درجة السؤال لازم تكون من ٠٫٢٥ إلى ٥ بزيادة ربع درجة.';
const IMAGE_ACCEPT = [...QUIZ_IMAGE_MIME_TYPES, ...QUIZ_IMAGE_EXTENSIONS.map((ext) => `.${ext}`)].join(',');

export function emptyQuestion(type: QuizQuestion['type'], id: string, isAr: boolean, points = 1): QuizQuestion {
  return {
    id, type, text: '', points, correctOptionIndex: -1, source: 'manual',
    options: type === 'mcq' ? ['', '', '', ''] : isAr ? ['صح', 'خطأ'] : ['True', 'False'],
  };
}

export function questionIssue(question: QuizQuestion) {
  if (!question.text.trim()) return { field: 'question-text' as const };
  const options = question.options.map((option) => option.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase());
  const invalidOption = options.findIndex((option, index) => !option || options.indexOf(option) !== index);
  const invalidCount = options.length < 2 || options.length > (question.type === 'mcq' ? 4 : 2);
  if (invalidCount || invalidOption >= 0) {
    return { field: 'question-options' as const, index: invalidOption >= 0 ? invalidOption : 0 };
  }
  if (!options[question.correctOptionIndex]) return { field: 'question-correct' as const };
  if (!isQuizQuestionMark(question.points)) return { field: 'question-points' as const };
}

export function invalidQuestion(question: QuizQuestion) {
  return Boolean(questionIssue(question));
}

export function QuestionEditor({
  question, courseId, isAr, onChange, onUploading, showErrors = false,
}: {
  question: QuizQuestion;
  courseId: string;
  isAr: boolean;
  onChange: (question: QuizQuestion) => void;
  onUploading?: (uploading: boolean) => void;
  showErrors?: boolean;
}) {
  const [pending, setPending] = useState<{ index: number | null; url: string; progress: number }>();
  const [error, setError] = useState<{ index: number | null; message: string; file?: File }>();
  const [dragTarget, setDragTarget] = useState<number | null>();
  const [removedCorrectAnswer, setRemovedCorrectAnswer] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadTarget = useRef<number | null>(null);
  const uploading = useRef(false);
  const currentQuestion = useRef(question);
  const label = (en: string, ar: string) => isAr ? ar : en;
  const issue = showErrors ? questionIssue(question) : undefined;
  const missingCorrect = issue?.field === 'question-correct' || (removedCorrectAnswer && question.correctOptionIndex === -1);
  const marksInvalid = !isQuizQuestionMark(question.points);
  const marksId = `question-points-${question.id}`;
  const change = (values: Partial<QuizQuestion>) => {
    const next = { ...question, ...values };
    currentQuestion.current = next;
    onChange(next);
  };
  const upload = async (file: File, index: number | null) => {
    if (uploading.current || !courseId) return;
    if (file.size > MAX_QUIZ_IMAGE_BYTES) {
      setError({ index, message: label('This image is larger than 5 MB. Choose a smaller image.', 'الصورة أكبر من ٥ ميجابايت. اختار صورة أصغر.') });
      return;
    }
    const extension = file.name.split('.').pop()?.toLowerCase();
    if (!QUIZ_IMAGE_EXTENSIONS.some((ext) => ext === extension) && !QUIZ_IMAGE_MIME_TYPES.some((type) => type === file.type)) {
      setError({ index, message: label('Choose a JPG, PNG, WebP, GIF, BMP or AVIF image.', 'اختار صورة JPG أو PNG أو WebP أو GIF أو BMP أو AVIF.') });
      return;
    }
    uploading.current = true;
    currentQuestion.current = question;
    setError(undefined);
    const url = URL.createObjectURL(file);
    setPending({ index, url, progress: 0 });
    onUploading?.(true);
    try {
      const imageId = await uploadQuizImage(courseId, file, (progress) => setPending({ index, url, progress }));
      const latest = currentQuestion.current;
      onChange(index === null ? { ...latest, imageId } : {
        ...latest,
        optionImages: [...(latest.optionImages ?? []).filter((image) => image.optionIndex !== index), { optionIndex: index, imageId }],
      });
    } catch (cause) {
      setError({ index, message: getApiErrorMessage(cause), file });
    } finally {
      uploading.current = false;
      setPending(undefined);
      onUploading?.(false);
      URL.revokeObjectURL(url);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  function removeOption(index: number) {
    if (question.correctOptionIndex === index) setRemovedCorrectAnswer(true);
    change({
      options: question.options.filter((_, option) => option !== index),
      optionImages: question.optionImages?.filter((image) => image.optionIndex !== index)
        .map((image) => ({ ...image, optionIndex: image.optionIndex > index ? image.optionIndex - 1 : image.optionIndex })),
      correctOptionIndex: question.correctOptionIndex === index ? -1
        : question.correctOptionIndex > index ? question.correctOptionIndex - 1 : question.correctOptionIndex,
    });
    setError(undefined);
  }

  function attachment(index: number | null) {
    const imageId = index === null ? question.imageId : question.optionImages?.find((image) => image.optionIndex === index)?.imageId;
    const preview = pending?.index === index ? pending : undefined;
    const title = index === null ? label('Question image', 'صورة السؤال') : label(`Option ${index + 1} image`, `صورة الاختيار ${index + 1}`);
    const sizeNoteId = `image-size-${question.id}-${index ?? 'question'}`;
    return <div className={`grid min-w-0 gap-2 rounded-xl border data-[drag-active=true]:border-primary data-[drag-active=true]:bg-primary/10 ${imageId || preview ? 'border-border/75' : 'border-dashed border-border'} ${index === null ? 'bg-background/30 p-3' : 'p-2'}`}
      data-drag-active={dragTarget === index || undefined}
      onDragOver={(event) => { event.preventDefault(); if (!pending && courseId) setDragTarget(index); }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDragTarget(undefined);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragTarget(undefined);
        const file = event.dataTransfer.files[0];
        if (file) void upload(file, index);
      }}>
      {preview ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview.url} alt={title} className="mx-auto max-h-32 max-w-full rounded-lg object-contain" />
      ) : imageId && <ProtectedQuestionImage path={bankImagePath(courseId, imageId)} isAr={isAr} alt={title} compact className="min-h-24" />}
      <div className="flex min-w-0 items-center gap-2">
        <Button type="button" size="sm" variant="outline" className="min-h-11 min-w-0 flex-1 whitespace-normal" disabled={!courseId || Boolean(pending)}
          aria-label={`${imageId ? label('Replace image', 'استبدال الصورة') : label('Add image', 'إضافة صورة')} · ${title}`}
          aria-describedby={sizeNoteId}
          onClick={() => { uploadTarget.current = index; fileInput.current?.click(); }}>
          {index === null && !imageId ? <UploadCloud className="size-4" aria-hidden="true" /> : <ImagePlus className="size-4" aria-hidden="true" />}
          {imageId ? label('Replace image', 'استبدال الصورة') : index === null ? title : label('Add image', 'إضافة صورة')}
        </Button>
        {imageId && <Button type="button" variant="outline" size="icon" className={`size-11 shrink-0 border-destructive/35 hover:border-destructive/60 ${QUIZ_DISMISS_CLASS}`} disabled={Boolean(pending)}
          aria-label={`${label('Remove image', 'إزالة الصورة')} · ${title}`} title={label('Remove image', 'إزالة الصورة')}
          onClick={() => change(index === null ? { imageId: undefined } : { optionImages: question.optionImages?.filter((image) => image.optionIndex !== index) })}>
          <X className="size-4" aria-hidden="true" />
        </Button>}
      </div>
      <p id={sizeNoteId} className="text-xs text-muted-foreground">
        {label('Up to 5 MB per image.', 'الحد الأقصى ٥ ميجابايت لكل صورة.')}
      </p>
      {index === null && !imageId && !preview && <p className="text-xs text-muted-foreground">{label('Optional. Drop an image or click to choose.', 'اختياري. اسحب صورة أو اضغط للاختيار.')}</p>}
      {preview && <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span role="status">{preview.progress >= 100 ? label('Processing image…', 'جاري تجهيز الصورة…') : label('Uploading image…', 'جاري رفع الصورة…')}</span>
          <bdi className="tabular-nums text-primary">{preview.progress}%</bdi>
        </div>
        <Progress className="h-2 bg-muted" aria-label={label('Uploading image', 'رفع الصورة')} value={preview.progress} />
      </div>}
      {error?.index === index && (error.file
        ? <QuizRetryState isAr={isAr} message={error.message} onRetry={() => { if (error.file) void upload(error.file, index); }} compact />
        : <p role="alert" className="text-sm text-destructive">{error.message}</p>)}
    </div>;
  }
  return (
    <div className="space-y-4">
      <div className="space-y-1.5 text-sm font-medium">
        <label htmlFor={`question-text-${question.id}`}>{isAr ? 'نص السؤال' : 'Question text'}</label>
        <Textarea id={`question-text-${question.id}`} aria-invalid={issue?.field === 'question-text'} value={question.text} maxLength={4000} onChange={(event) => change({ text: event.target.value })} />
      </div>
      <div className="space-y-1.5 text-start">
        <div className="flex items-center gap-3">
          <label htmlFor={marksId} className="text-sm font-medium">{label('Question marks', 'درجة السؤال')}</label>
          <Input id={marksId} type="number" min={QUIZ_MARK_STEP} max={MAX_QUIZ_QUESTION_MARKS} step={QUIZ_MARK_STEP}
            inputMode="decimal" dir="ltr" className="w-24 text-start" value={question.points || ''}
            aria-invalid={marksInvalid} aria-describedby={`${marksId}-note`}
            onChange={(event) => change({ points: Number(event.target.value) })} />
        </div>
        <p id={`${marksId}-note`} className={`text-xs ${marksInvalid ? 'text-destructive' : 'text-muted-foreground'}`}>
          {marksInvalid ? label(QUIZ_MARKS_ERROR, QUIZ_MARKS_ERROR_AR) : label('0.25–5 marks, in increments of 0.25.', 'من ٠٫٢٥ إلى ٥ درجة، بزيادة ربع درجة.')}
        </p>
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">{isAr ? 'الاختيارات والإجابة الصحيحة' : 'Options and correct answer'}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
        {question.options.map((option, index) => (
          <div key={index} className={`min-w-0 space-y-2 rounded-xl border p-2.5 ${question.correctOptionIndex === index ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-border bg-background/30'}`}>
            <div className="flex items-center gap-2">
            <CorrectAnswerRadio
              id={index === 0 ? `question-correct-${question.id}` : undefined}
              name={`correct-${question.id}`}
              label={isAr ? `الاختيار الصحيح ${index + 1}` : `Correct option ${index + 1}`}
              checked={question.correctOptionIndex === index}
              onChange={() => change({ correctOptionIndex: index })}
              describedBy={missingCorrect ? `missing-correct-${question.id}` : undefined}
              invalid={missingCorrect}
            />
            {question.type === 'mcq' && <bdi aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-bold text-foreground">{quizOptionLetter(index, isAr)}</bdi>}
            <Input
              id={`question-options-${question.id}-${index}`}
              aria-label={isAr ? `الاختيار ${index + 1}` : `Option ${index + 1}`}
              aria-invalid={issue?.field === 'question-options' && issue.index === index}
              placeholder={label(`Option ${index + 1}`, `اختيار ${index + 1}`)}
              maxLength={1000}
              value={option}
              onChange={(event) => change({ options: question.options.map((item, i) => i === index ? event.target.value : item) })}
            />
            {question.type === 'mcq' && question.options.length > 2 && <Button type="button" variant="ghost" size="icon" className={`size-8 shrink-0 ${QUIZ_DISMISS_CLASS}`}
              disabled={Boolean(pending)} onClick={() => removeOption(index)}
              aria-label={label(`Remove option ${index + 1}`, `إزالة الاختيار ${index + 1}`)}><X className="size-4" aria-hidden="true" /></Button>}
            </div>
            {question.type === 'mcq' && attachment(index)}
          </div>
        ))}
        </div>
        {missingCorrect && <p id={`missing-correct-${question.id}`} className="text-xs text-destructive">
          {label('Select the correct answer.', 'حدد الإجابة الصحيحة.')}
        </p>}
        {question.type === 'mcq' && question.options.length < 4 && <Button type="button" variant="outline" size="sm"
          disabled={Boolean(pending)} onClick={() => change({ options: [...question.options, ''] })}>
          <Plus className="size-4" aria-hidden="true" />{label('Add option', 'إضافة اختيار')}
        </Button>}
      </fieldset>
      <label className="block space-y-1.5 text-sm font-medium">
        <span>{isAr ? 'الشرح بعد إتاحة المراجعة' : 'Explanation shown in review'}</span>
        <Textarea value={question.explanation ?? ''} maxLength={4000} onChange={(event) => change({ explanation: event.target.value })} />
      </label>
      {question.type === 'mcq' && <>
        <input ref={fileInput} type="file" hidden accept={IMAGE_ACCEPT} onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void upload(file, uploadTarget.current);
        }} />
        {attachment(null)}
      </>}
    </div>
  );
}
