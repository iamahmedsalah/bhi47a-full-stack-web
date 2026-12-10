'use client';

import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, CheckCircle2, Database, Download, FileSpreadsheet, ImagePlus, LoaderCircle, Pencil, Plus, Replace, RotateCcw, Save, TriangleAlert, UploadCloud, X } from 'lucide-react';
import { QUIZ_MARKS_ERROR } from '@student-portal/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getApiErrorMessage } from '@/lib/api';
import {
  archiveBankQuestion, commitBankImport, downloadQuestionsTemplate, listBankQuestions, previewBankImport, restoreBankQuestion, saveBankQuestion, uploadQuizImage,
  type BankImportPreview, type BankQuestion, type BankQuestionStatus, type QuestionType, type QuizQuestion,
} from '../../api';
import { emptyQuestion, invalidQuestion, QuestionEditor, QUIZ_MARKS_ERROR_AR } from './question-editor';
import { QuizRetryState } from '../quiz-retry-state';

const importErrorsAr: Record<string, string> = {
  [QUIZ_MARKS_ERROR]: QUIZ_MARKS_ERROR_AR,
  'Enter the first two options (option_a and option_b)': 'اكتب نص أول اختيارين.',
  'Place each image in a question_image or option image column': 'حط الصورة في عمود صورة السؤال أو صورة الاختيار.',
  'An option image is attached to an empty option': 'الصورة مرتبطة باختيار فاضي. اكتب نص الاختيار أو شيل الصورة.',
  'Images are only allowed for multiple-choice questions': 'الصور متاحة لأسئلة الاختيار من متعدد.',
  'Use JPG, PNG, WebP, GIF, BMP or AVIF images': 'استخدم صورة JPG أو PNG أو WebP أو GIF أو BMP أو AVIF.',
  'Use one image per question or option cell': 'استخدم صورة واحدة لكل خلية صورة.',
  'Enter 2 to 4 distinct answer options': 'اكتب من اختيارين لأربعة اختيارات مختلفة.',
};

export function QuestionBankPicker({ courseId, userId, isAr, onAdd, onUploading }: {
  courseId: string; userId: string; isAr: boolean; onAdd: (questions: QuizQuestion[]) => void;
  onUploading: (uploading: boolean) => void;
}) {
  const label = (en: string, ar: string) => isAr ? ar : en;
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [type, setType] = useState<'all' | QuestionType>('all');
  const [onlyMine, setOnlyMine] = useState(false);
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [page, setPage] = useState(1);
  const [bankStatus, setBankStatus] = useState<BankQuestionStatus>('active');
  const archived = bankStatus === 'archived';
  const [selected, setSelected] = useState<Record<string, BankQuestion>>({});
  const [editing, setEditing] = useState<QuizQuestion>();
  const [editId, setEditId] = useState<string>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [archive, setArchive] = useState<BankQuestion>();
  const query = useQuery({
    queryKey: ['question-bank', courseId, search, type, userId, onlyMine, sort, page, bankStatus],
    queryFn: () => listBankQuestions(courseId, { search: search || undefined, type: type === 'all' ? undefined : type, createdBy: onlyMine ? userId : undefined, sort, page, status: bankStatus }),
  });
  const selectedQuestions = Object.values(selected);

  async function mutate(work: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await work();
      await client.invalidateQueries({ queryKey: ['question-bank', courseId] });
    } catch (error) {
      setMessage(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label={label('Question status', 'حالة الأسئلة')}>
        <Button type="button" size="sm" variant={archived ? 'outline' : 'default'} aria-pressed={!archived}
          disabled={busy || uploading} onClick={() => { setBankStatus('active'); setPage(1); }}>
          <Database className="size-4" aria-hidden="true" />{label('Active questions', 'الأسئلة النشطة')}
        </Button>
        <Button type="button" size="sm" variant={archived ? 'default' : 'outline'} aria-pressed={archived}
          disabled={busy || uploading} onClick={() => { setBankStatus('archived'); setPage(1); setEditing(undefined); }}>
          <Archive className="size-4" aria-hidden="true" />{label('Archived questions', 'الأسئلة المؤرشفة')}
        </Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <form onSubmit={(event) => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get('search');
          setSearch(typeof value === 'string' ? value.trim() : '');
          setPage(1);
        }} className="flex gap-2">
          <Input name="search" aria-label={label('Search question text', 'ابحث بنص السؤال')} maxLength={100} placeholder={label('Search question text', 'ابحث بنص السؤال')} />
          <Button type="submit" variant="outline">{label('Search', 'بحث')}</Button>
        </form>
        <Select value={type} onValueChange={(value) => { setType(value as typeof type); setPage(1); }}>
          <SelectTrigger aria-label={label('Question type', 'نوع السؤال')}><SelectValue /></SelectTrigger>
          <SelectContent dir={isAr ? 'rtl' : 'ltr'}>
            <SelectItem value="all">{label('All types', 'كل الأنواع')}</SelectItem>
            <SelectItem value="mcq">{label('Multiple choice', 'اختيار من متعدد')}</SelectItem>
            <SelectItem value="true_false">{label('True or false', 'صح أم خطأ')}</SelectItem>
          </SelectContent>
        </Select>
        <Button variant="outline" disabled={archived} onClick={() => {
          setEditing(emptyQuestion(type === 'true_false' ? type : 'mcq', crypto.randomUUID(), isAr));
          setEditId(undefined);
        }}><Plus className="size-4" aria-hidden />{label('New bank question', 'سؤال جديد في البنك')}</Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={onlyMine} onCheckedChange={(checked) => { setOnlyMine(checked === true); setPage(1); }} />
          {label('My questions', 'أسئلتي')}
        </label>
        <Select value={sort} onValueChange={(value) => { setSort(value === 'oldest' ? 'oldest' : 'newest'); setPage(1); }}>
          <SelectTrigger className="w-auto" aria-label={label('Sort questions', 'ترتيب الأسئلة')}><SelectValue /></SelectTrigger>
          <SelectContent dir={isAr ? 'rtl' : 'ltr'}>
            <SelectItem value="newest">{label('Newest first', 'الأحدث أولًا')}</SelectItem>
            <SelectItem value="oldest">{label('Oldest first', 'الأقدم أولًا')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {query.isPending && <p role="status">{label('Loading questions…', 'جاري تحميل الأسئلة…')}</p>}
      {query.isError && <QuizRetryState isAr={isAr} message={getApiErrorMessage(query.error)}
        retrying={query.isFetching} onRetry={() => void query.refetch()} compact />}
      {query.data?.items.length === 0 && <p className="text-sm text-muted-foreground">{label('No matching questions.', 'لا توجد أسئلة مطابقة.')}</p>}
      <ul className="divide-y divide-border rounded-xl border border-border">
        {query.data?.items.map((item) => (
          <li key={item._id} className="flex items-center gap-2 p-3">
            {!archived && <Checkbox checked={Boolean(selected[item._id])} aria-label={item.text} onCheckedChange={(checked) => {
              setSelected((previous) => {
                const next = { ...previous };
                if (checked) next[item._id] = item;
                else delete next[item._id];
                return next;
              });
            }} />}
            <div className="min-w-0 flex-1 break-words text-sm">
              <p>{item.text}</p>
              <p className="text-xs text-muted-foreground">
                <bdi>{(isAr ? item.creatorNameAr || item.creatorNameEn : item.creatorNameEn || item.creatorNameAr) || label('Author unavailable', 'اسم صاحب السؤال غير متاح')}</bdi>
                {' · '}{item.source === 'excel' ? 'Excel' : label('Manual entry', 'إدخال يدوي')}
              </p>
            </div>
            <span className="text-xs tabular-nums text-muted-foreground">{item.points}</span>
            {item.canEdit && archived && <Button type="button" size="sm" variant="outline" disabled={busy}
              onClick={() => void mutate(async () => {
                await restoreBankQuestion(courseId, item._id);
                if (page > 1 && query.data?.items.length === 1) setPage(page - 1);
                setMessage(label('Question restored.', 'تم استرداد السؤال.'));
              })}><RotateCcw className="size-4" aria-hidden="true" />{label('Restore question', 'استرداد السؤال')}</Button>}
            {item.canEdit && !archived && <>
              <Button size="icon" variant="ghost" aria-label={label('Edit bank question', 'تعديل سؤال البنك')} title={label('Edit bank question', 'تعديل سؤال البنك')} onClick={() => {
                setEditing({ ...item, id: item._id });
                setEditId(item._id);
              }}><Pencil className="size-4" aria-hidden /></Button>
              <Button size="icon" variant="ghost" aria-label={label('Archive question', 'أرشفة السؤال')} title={label('Archive question', 'أرشفة السؤال')} onClick={() => setArchive(item)}>
                <Archive className="size-4" aria-hidden />
              </Button>
            </>}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>{label('Previous', 'السابق')}</Button>
          <span className="text-xs">{page} / {Math.max(1, query.data?.totalPages ?? 1)}</span>
          <Button variant="outline" disabled={page >= (query.data?.totalPages ?? 1)} onClick={() => setPage(page + 1)}>{label('Next', 'التالي')}</Button>
        </div>
        {!archived && <Button disabled={!selectedQuestions.length} onClick={() => {
          onAdd(selectedQuestions.map((question) => ({
            id: crypto.randomUUID(), bankQuestionId: question._id, type: question.type, text: question.text,
            options: question.options, points: question.points, correctOptionIndex: question.correctOptionIndex,
            explanation: question.explanation, imageId: question.imageId, optionImages: question.optionImages, source: question.source,
          })));
          setSelected({});
        }}>{label('Add selected to quiz', 'إضافة المحدد للاختبار')} ({selectedQuestions.length})</Button>}
      </div>
      {!archived && editing && (
        <section className="space-y-3 rounded-xl border border-border p-4">
          {!editId && <Select value={editing.type} onValueChange={(value) => setEditing(emptyQuestion(value as QuestionType, editing.id, isAr))}>
            <SelectTrigger aria-label={label('Question type', 'نوع السؤال')}><SelectValue /></SelectTrigger>
            <SelectContent dir={isAr ? 'rtl' : 'ltr'}>
              <SelectItem value="mcq">{label('Multiple choice', 'اختيار من متعدد')}</SelectItem>
              <SelectItem value="true_false">{label('True or false', 'صح أم خطأ')}</SelectItem>
            </SelectContent>
          </Select>}
          <QuestionEditor key={editing.id} question={editing} courseId={courseId} isAr={isAr} onChange={setEditing} onUploading={(value) => {
            setUploading(value);
            onUploading(value);
          }} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || uploading || invalidQuestion(editing)} onClick={() => void mutate(async () => {
              const saved = await saveBankQuestion(courseId, editing, editId);
              const savedQuestion = 'question' in saved ? saved.question : saved;
              setSelected((previous) => previous[savedQuestion._id]
                ? { ...previous, [savedQuestion._id]: { ...previous[savedQuestion._id], ...savedQuestion } }
                : previous);
              setMessage('duplicate' in saved && saved.duplicate
                ? label('This question already exists in the bank.', 'السؤال موجود بالفعل في البنك.')
                : label('Question saved.', 'تم حفظ السؤال.'));
              setEditing(undefined);
            })}><Save className="size-4" aria-hidden />{label('Save to bank', 'حفظ في البنك')}</Button>
            <Button disabled={busy || uploading} variant="outline" onClick={() => setEditing(undefined)}>{label('Cancel', 'إلغاء')}</Button>
          </div>
        </section>
      )}
      {message && <p role="status" className="text-sm">{message}</p>}
      <ConfirmDialog dir={isAr ? 'rtl' : 'ltr'} open={Boolean(archive)} onOpenChange={(open) => { if (!open) setArchive(undefined); }}
        title={label('Archive bank question?', 'أرشفة سؤال البنك؟')}
        description={label('This hides the question from the bank. Its saved copies stay in existing quizzes.', 'السؤال هيختفي من البنك، ونسخه المحفوظة هتفضل في الكويزات الموجودة.')}
        confirmLabel={label('Archive', 'أرشفة')} cancelLabel={label('Cancel', 'إلغاء')}
        onConfirm={() => {
          if (!archive) return;
          const id = archive._id;
          void mutate(async () => {
            await archiveBankQuestion(courseId, id);
            if (page > 1 && query.data?.items.length === 1) setPage(page - 1);
            setSelected((previous) => { const next = { ...previous }; delete next[id]; return next; });
            setArchive(undefined);
          });
        }} />
    </div>
  );
}

export function ExcelImportPreview({ courseId, isAr, onApply, onUploading }: {
  courseId: string; isAr: boolean; onApply: (questions: QuizQuestion[], replace: boolean) => void;
  onUploading: (uploading: boolean) => void;
}) {
  const label = (en: string, ar: string) => isAr ? ar : en;
  const [preview, setPreview] = useState<BankImportPreview>();
  const [file, setFile] = useState<File>();
  const [dragActive, setDragActive] = useState(false);
  const [operation, setOperation] = useState<'preview' | 'template' | 'bank' | 'apply'>();
  const [imageProgress, setImageProgress] = useState<number>();
  const [replace, setReplace] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<{ message: string; onRetry?: () => void }>();
  const [bankIds, setBankIds] = useState<Record<string, string>>({});
  const fileInput = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const uploaded = useRef(new Map<string, string>());
  const client = useQueryClient();
  const canApply = Boolean(preview?.questions.length) && !operation;

  async function run(action: NonNullable<typeof operation>, work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setStatus('');
    setError(undefined);
    setOperation(action);
    if (action === 'bank' || action === 'apply') onUploading(true);
    try { await work(); }
    catch (cause) { setError({ message: getApiErrorMessage(cause), onRetry: () => void run(action, work) }); }
    finally {
      inFlight.current = false;
      setOperation(undefined);
      setImageProgress(undefined);
      if (action === 'bank' || action === 'apply') onUploading(false);
    }
  }

  async function materializeQuestions() {
    const questions: QuizQuestion[] = [];
    const rows = preview?.rows ?? [];
    const imageCount = rows.reduce((count, row) => count + (row.images?.length ?? 0), 0);
    let completed = 0;
    if (imageCount) setImageProgress(0);
    for (const { question, rowNum, images } of rows) {
      const next = { ...question, bankQuestionId: bankIds[question.id] };
      for (const image of images ?? []) {
        const source = `data:${image.contentType};base64,${image.base64}`;
        let imageId = uploaded.current.get(source);
        if (!imageId) {
          const bytes = Uint8Array.from(atob(image.base64), (character) => character.charCodeAt(0));
          const file = new File([bytes], `row-${rowNum}.${image.contentType.split('/')[1]}`, { type: image.contentType });
          try {
            imageId = await uploadQuizImage(courseId, file, (progress) => {
              setImageProgress(Math.round((completed * 100 + progress) / imageCount));
            });
          } catch (cause) {
            throw new Error(`${label('Could not upload an image in row', 'تعذّر رفع صورة في الصف')} ${rowNum}. ${getApiErrorMessage(cause)}`);
          }
          uploaded.current.set(source, imageId);
        }
        completed++;
        setImageProgress(Math.round(completed * 100 / imageCount));
        if (image.optionIndex === undefined) next.imageId = imageId;
        else next.optionImages = [...(next.optionImages ?? []), { optionIndex: image.optionIndex, imageId }];
      }
      questions.push(next);
    }
    return questions;
  }

  function apply(replace: boolean) {
    void run('apply', async () => onApply(await materializeQuestions(), replace));
  }

  function clearFile() {
    setFile(undefined);
    setPreview(undefined);
    uploaded.current.clear();
    setBankIds({});
    setStatus('');
    setError(undefined);
  }

  function inspect(selected: File) {
    if (inFlight.current) return;
    clearFile();
    if (!/\.(xlsx|csv)$/i.test(selected.name)) {
      setError({ message: label('Choose an .xlsx or .csv file.', 'اختار ملف بصيغة ‎.xlsx أو ‎.csv.') });
      return;
    }
    if (selected.size > 5 * 1024 * 1024) {
      setError({ message: label('Choose a file up to 5 MB.', 'اختار ملف بحجم ٥ ميجابايت أو أقل.') });
      return;
    }
    setFile(selected);
    void run('preview', async () => setPreview(await previewBankImport(courseId, selected)));
  }

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">{label('Import questions', 'استيراد الأسئلة')}</h3>
      <Button type="button" variant="outline" size="sm" disabled={Boolean(operation)} onClick={() => void run('template', () => downloadQuestionsTemplate('xlsx', 2))}>
        <Download className="size-4" aria-hidden="true" />{label('Excel template', 'قالب Excel')}
      </Button>
    </div>
    <div className="relative"
      onDragOver={(event) => { event.preventDefault(); if (!operation) setDragActive(true); }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDragActive(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragActive(false);
        const selected = event.dataTransfer.files[0];
        if (selected) inspect(selected);
      }}
    >
      <input ref={fileInput} type="file" hidden accept=".xlsx,.csv" aria-label={label('Question spreadsheet', 'ملف الأسئلة')} onChange={(event) => {
        const selected = event.target.files?.[0];
        event.target.value = '';
        if (selected) inspect(selected);
      }} />
      <button type="button" disabled={Boolean(operation)} data-drag-active={dragActive || undefined}
        aria-label={label('Choose or drop a question file', 'اختار أو اسحب ملف الأسئلة')}
        onClick={() => fileInput.current?.click()}
        className="group flex w-full min-w-0 flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-border/80 bg-background/35 px-10 py-6 text-center text-sm transition-colors hover:border-primary/60 hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-70 data-[drag-active=true]:border-primary data-[drag-active=true]:bg-primary/10"
      >
        {operation === 'preview' ? <LoaderCircle className="size-7 animate-spin text-primary" aria-hidden="true" />
          : file ? <FileSpreadsheet className="size-7 text-primary" aria-hidden="true" />
          : <UploadCloud className="size-7 text-primary" aria-hidden="true" />}
        {file ? <bdi className="max-w-full truncate font-semibold">{file.name}</bdi>
          : <span className="font-semibold">{label('Drop a file here or click to choose', 'اسحب الملف هنا أو اضغط للاختيار')}</span>}
        <span className="text-xs text-muted-foreground">{file ? label('Click to choose another file', 'اضغط لاختيار ملف تاني') : <bdi dir="ltr">.xlsx, .csv</bdi>}</span>
      </button>
      {file && !operation && <Button type="button" variant="ghost" size="icon" className="absolute end-2 top-2"
        title={label('Remove file', 'إزالة الملف')} aria-label={label('Remove file', 'إزالة الملف')} onClick={clearFile}>
        <X className="size-4" aria-hidden="true" />
      </Button>}
    </div>
    {operation && <p role="status" className="text-xs text-muted-foreground">
      {(operation === 'apply' || operation === 'bank') && preview?.rows.some((row) => row.images?.length)
        ? label('Processing question images…', 'جاري تجهيز صور الأسئلة…')
        : label('Processing…', 'جاري المعالجة…')}
    </p>}
    {error && (error.onRetry
      ? <QuizRetryState isAr={isAr} compact message={error.message} onRetry={error.onRetry} />
      : <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-center text-sm text-destructive">{error.message}</p>)}
    {status && <p role="status" className="text-sm">{status}</p>}
    {preview && <>
      <section aria-label={label('Import preview', 'معاينة الاستيراد')} className="space-y-3 rounded-2xl border border-border bg-background/35 p-3 sm:p-4">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { title: label('Rows', 'الصفوف'), value: preview.totalRows, icon: FileSpreadsheet },
            { title: label('Valid', 'صالح'), value: preview.validCount, icon: CheckCircle2, tone: 'text-emerald-600 dark:text-emerald-400' },
            { title: label('Duplicates', 'مكرر'), value: preview.duplicates, icon: Replace, tone: 'text-amber-600 dark:text-amber-400' },
            { title: label('Invalid', 'غير صالح'), value: preview.totalRows - preview.validCount, icon: TriangleAlert, tone: 'text-destructive' },
          ].map(({ title, value, icon: Icon, tone }) => <div key={title} className="rounded-xl border border-border bg-card p-2.5">
            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icon className={`size-3.5 ${tone ?? ''}`} aria-hidden="true" />{title}</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd>
          </div>)}
        </dl>
        {preview.errors.length > 0 && <details open className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <summary className="cursor-pointer font-semibold">{label('Rows to fix', 'صفوف تحتاج تصحيح')} ({preview.errors.length})</summary>
          <ul className="mt-2 max-h-40 list-disc space-y-1 overflow-auto ps-5" tabIndex={0}>
            {preview.errors.map((message, index) => {
              const rowError = /^(?:Row\s*\/\s*)?السطر (\d+):\s*([\s\S]*)$/.exec(message);
              const reason = rowError?.[2] ?? message;
              return <li key={`${index}-${message}`}>
                {rowError && <span className="me-2 font-semibold">{label('Row', 'السطر')} {rowError[1]}</span>}
                <bdi>{isAr ? importErrorsAr[reason] ?? reason : reason}</bdi>
              </li>;
            })}
          </ul>
        </details>}
        {preview.rows.length > 0 && <div className="max-h-64 overflow-auto rounded-xl border border-border" tabIndex={0}>
          <table className="w-full text-start text-sm">
            <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
              <tr><th scope="col" className="p-2 text-start">{label('Row', 'الصف')}</th><th scope="col" className="p-2 text-start">{label('Question', 'السؤال')}</th><th scope="col" className="p-2 text-start">{label('Marks', 'الدرجة')}</th></tr>
            </thead>
            <tbody className="divide-y divide-border border-t border-border">
              {preview.rows.map(({ question, rowNum, duplicate, images }) => <tr key={question.id}>
                <td className="p-2 align-top tabular-nums">{rowNum}</td>
                <td className="min-w-0 break-words p-2"><p className="font-medium"><bdi>{question.text}</bdi> {duplicate && <span className="text-xs text-amber-600 dark:text-amber-400">{label('Duplicate', 'مكرر')}</span>}</p>
                  <p className="text-xs text-muted-foreground"><bdi>{question.options.join(' · ')}</bdi></p>
                  {images?.length ? <div className="mt-2 flex flex-wrap gap-2">
                    {images.map(({ optionIndex, contentType, base64 }) => {
                      const caption = optionIndex === undefined ? label('Question image', 'صورة السؤال') : label(`Option ${optionIndex + 1}`, `الاختيار ${optionIndex + 1}`);
                      return <figure key={optionIndex ?? 'question'} className="rounded-lg border border-border p-1">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`data:${contentType};base64,${base64}`} alt={caption} className="h-12 w-16 object-contain" />
                        <figcaption className="text-xs text-muted-foreground">{caption}</figcaption>
                      </figure>;
                    })}
                  </div> : null}</td>
                <td className="p-2 align-top tabular-nums">{question.points}</td>
              </tr>)}
            </tbody>
          </table>
        </div>}
      </section>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!canApply} onClick={() => apply(false)}><Plus className="size-4" aria-hidden="true" />{label('Add to quiz', 'إضافة للكويز')}</Button>
        <Button disabled={!canApply} variant="outline" onClick={() => setReplace(true)}><Replace className="size-4" aria-hidden="true" />{label('Replace selection', 'استبدال الأسئلة')}</Button>
        <Button disabled={!canApply} variant="outline" onClick={() => void run('bank', async () => {
          const results = await commitBankImport(courseId, await materializeQuestions());
          setBankIds(Object.fromEntries(results.flatMap((result) => result.bankQuestionId ? [[result.id, result.bankQuestionId]] : [])));
          const duplicates = results.filter((result) => result.duplicate).length;
          const failed = results.filter((result) => result.error).length;
          setStatus(`${label('New', 'جديد')} ${results.length - duplicates - failed} · ${label('Reused', 'معاد استخدامه')} ${duplicates} · ${label('Failed', 'تعذر حفظه')} ${failed}`);
          await client.invalidateQueries({ queryKey: ['question-bank', courseId] });
        })}><Database className="size-4" aria-hidden="true" />{label('Save to bank', 'حفظ في البنك')}</Button>
      </div>
    </>}
    {imageProgress !== undefined && <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span role="status">{imageProgress < 100 ? label('Uploading spreadsheet images…', 'جاري رفع صور الشيت…') : label('Preparing questions…', 'جاري تجهيز الأسئلة…')}</span>
        <bdi className="tabular-nums text-primary">{imageProgress}%</bdi>
      </div>
      <Progress className="h-2 bg-muted" aria-label={label('Uploading spreadsheet images', 'رفع صور الشيت')} value={imageProgress} />
    </div>}
    <p className="flex items-start gap-2 text-xs text-muted-foreground"><ImagePlus className="size-4 shrink-0" aria-hidden="true" />
      {label('Use the image columns in Excel. The workbook and the combined images each have a 5 MB limit.', 'حط الصور في أعمدة الصور في Excel. الحد الأقصى ٥ ميجابايت للملف و٥ ميجابايت لإجمالي الصور.')}
    </p>
    <ConfirmDialog dir={isAr ? 'rtl' : 'ltr'} open={replace} onOpenChange={setReplace}
      title={label('Replace the selected questions?', 'استبدال الأسئلة الحالية؟')}
      description={label('The valid imported rows will replace the questions in this editor.', 'الصفوف الصالحة ستحل محل الأسئلة الموجودة في المحرر.')}
      confirmLabel={label('Replace', 'استبدال')} cancelLabel={label('Cancel', 'إلغاء')} onConfirm={() => apply(true)} />
  </div>;
}
