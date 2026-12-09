'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Download, Pencil, Plus, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { getApiErrorMessage } from '@/lib/api';
import {
  archiveBankQuestion, commitBankImport, downloadQuestionsTemplate, listBankQuestions, previewBankImport, saveBankQuestion,
  type BankImportPreview, type BankQuestion, type QuestionType, type QuizQuestion,
} from '../../api';
import { emptyQuestion, invalidQuestion, QuestionEditor } from './question-editor';

export function QuestionBankPicker({ courseId, userId, isAr, onAdd }: {
  courseId: string; userId: string; isAr: boolean; onAdd: (questions: QuizQuestion[]) => void;
}) {
  const label = (en: string, ar: string) => isAr ? ar : en;
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [type, setType] = useState<'all' | QuestionType>('all');
  const [onlyMine, setOnlyMine] = useState(false);
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Record<string, BankQuestion>>({});
  const [editing, setEditing] = useState<QuizQuestion>();
  const [editId, setEditId] = useState<string>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [archive, setArchive] = useState<BankQuestion>();
  const query = useQuery({
    queryKey: ['question-bank', courseId, search, type, userId, onlyMine, sort, page],
    queryFn: () => listBankQuestions(courseId, { search: search || undefined, type: type === 'all' ? undefined : type, createdBy: onlyMine ? userId : undefined, sort, page }),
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
        <Button variant="outline" onClick={() => {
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
      {query.isError && <p role="alert">{getApiErrorMessage(query.error)} <Button onClick={() => void query.refetch()} variant="ghost">{label('Retry', 'إعادة المحاولة')}</Button></p>}
      {query.data?.items.length === 0 && <p className="text-sm text-muted-foreground">{label('No matching questions.', 'لا توجد أسئلة مطابقة.')}</p>}
      <ul className="divide-y divide-border rounded-xl border border-border">
        {query.data?.items.map((item) => (
          <li key={item._id} className="flex items-center gap-2 p-3">
            <Checkbox checked={Boolean(selected[item._id])} aria-label={item.text} onCheckedChange={(checked) => {
              setSelected((previous) => {
                const next = { ...previous };
                if (checked) next[item._id] = item;
                else delete next[item._id];
                return next;
              });
            }} />
            <span className="min-w-0 flex-1 break-words text-sm">{item.text}</span>
            <span className="text-xs tabular-nums text-muted-foreground">{item.points}</span>
            {item.canEdit && <>
              <Button size="icon" variant="ghost" aria-label={label('Edit bank question', 'تعديل سؤال البنك')} title={label('Edit bank question', 'تعديل سؤال البنك')} onClick={() => {
                setEditing({ id: item._id, type: item.type, text: item.text, options: item.options, points: item.points, correctOptionIndex: item.correctOptionIndex, explanation: item.explanation, imageId: item.imageId });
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
        <Button disabled={!selectedQuestions.length} onClick={() => {
          onAdd(selectedQuestions.map((question) => ({
            id: crypto.randomUUID(), bankQuestionId: question._id, type: question.type, text: question.text,
            options: question.options, points: question.points, correctOptionIndex: question.correctOptionIndex,
            explanation: question.explanation, imageId: question.imageId, source: question.source,
          })));
          setSelected({});
        }}>{label('Add selected to quiz', 'إضافة المحدد للاختبار')} ({selectedQuestions.length})</Button>
      </div>
      {editing && (
        <section className="space-y-3 rounded-xl border border-border p-4">
          {!editId && <Select value={editing.type} onValueChange={(value) => setEditing(emptyQuestion(value as QuestionType, editing.id, isAr))}>
            <SelectTrigger aria-label={label('Question type', 'نوع السؤال')}><SelectValue /></SelectTrigger>
            <SelectContent dir={isAr ? 'rtl' : 'ltr'}>
              <SelectItem value="mcq">{label('Multiple choice', 'اختيار من متعدد')}</SelectItem>
              <SelectItem value="true_false">{label('True or false', 'صح أم خطأ')}</SelectItem>
            </SelectContent>
          </Select>}
          <QuestionEditor key={editing.id} question={editing} courseId={courseId} isAr={isAr} onChange={setEditing} onUploading={setUploading} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || uploading || invalidQuestion(editing)} onClick={() => void mutate(async () => {
              const saved = await saveBankQuestion(courseId, editing, editId);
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
        title={label('Archive bank question?', 'أرشفة سؤال البنك؟')} description={archive?.text}
        confirmLabel={label('Archive', 'أرشفة')} cancelLabel={label('Cancel', 'إلغاء')}
        onConfirm={() => {
          if (!archive) return;
          const id = archive._id;
          void mutate(async () => {
            await archiveBankQuestion(courseId, id);
            setSelected((previous) => { const next = { ...previous }; delete next[id]; return next; });
            setArchive(undefined);
          });
        }} />
    </div>
  );
}

export function ExcelImportPreview({ courseId, isAr, onApply }: {
  courseId: string; isAr: boolean; onApply: (questions: QuizQuestion[], replace: boolean) => void;
}) {
  const label = (en: string, ar: string) => isAr ? ar : en;
  const [preview, setPreview] = useState<BankImportPreview>();
  const [busy, setBusy] = useState(false);
  const [replace, setReplace] = useState(false);
  const [status, setStatus] = useState('');
  const [bankIds, setBankIds] = useState<Record<string, string>>({});
  const client = useQueryClient();
  const questions = preview?.questions.map((question) => ({ ...question, bankQuestionId: bankIds[question.id] })) ?? [];
  const mcqCount = questions.filter((question) => question.type === 'mcq').length;
  const total = questions.reduce((sum, question) => sum + question.points, 0);

  async function run(work: () => Promise<void>) {
    setStatus('');
    setBusy(true);
    try { await work(); }
    catch (error) { setStatus(getApiErrorMessage(error)); }
    finally { setBusy(false); }
  }

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-2">
      <Input type="file" accept=".xlsx,.xls,.csv" aria-label={label('Question spreadsheet', 'ملف الأسئلة')} className="max-w-md" disabled={busy} onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) void run(async () => {
          setPreview(undefined);
          setBankIds({});
          setPreview(await previewBankImport(courseId, file));
        });
        event.target.value = '';
      }} />
      {(['xlsx', 'csv'] as const).map((format) => (
        <Button key={format} variant="outline" disabled={busy} onClick={() => void run(() => downloadQuestionsTemplate(format, 2))}>
          <Download className="size-4" aria-hidden />{label('Template', 'قالب')} {format.toUpperCase()}
        </Button>
      ))}
    </div>
    {busy && <p role="status">{label('Processing…', 'جاري المعالجة…')}</p>}
    {status && <p role="status">{status}</p>}
    {preview && <>
      <p className="text-sm">{label('Rows', 'الصفوف')} {preview.totalRows} · {label('Valid', 'صالح')} {preview.validCount} · {label('Duplicates', 'مكرر')} {preview.duplicates} · {label('Invalid', 'غير صالح')} {preview.totalRows - preview.validCount}</p>
      <p className="text-sm">{label('Multiple choice', 'اختيار من متعدد')} {mcqCount} · {label('True or false', 'صح أم خطأ')} {questions.length - mcqCount} · {label('Marks', 'الدرجات')} {total}</p>
      {preview.errors.length > 0 && <ul className="max-h-40 list-disc overflow-auto ps-5 text-sm text-destructive">{preview.errors.map((error) => <li key={error}>{error}</li>)}</ul>}
      <ul className="max-h-64 space-y-2 overflow-auto">
        {preview.rows.map(({ question, rowNum, duplicate }) => <li key={question.id} className="rounded-lg border border-border p-3 text-sm">
          <p className="font-medium">{rowNum}. {question.text} {duplicate && <span className="text-amber-500">({label('Duplicate', 'مكرر')})</span>}</p>
          <p className="text-muted-foreground">{question.options.join(' · ')}</p>
        </li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!questions.length || busy} variant="outline" onClick={() => void run(async () => {
          const results = await commitBankImport(courseId, preview.questions);
          setBankIds(Object.fromEntries(results.flatMap((result) => result.bankQuestionId ? [[result.id, result.bankQuestionId]] : [])));
          const duplicates = results.filter((result) => result.duplicate).length;
          const failed = results.filter((result) => result.error).length;
          setStatus(`${label('New', 'جديد')} ${results.length - duplicates - failed} · ${label('Reused', 'معاد استخدامه')} ${duplicates} · ${label('Failed', 'تعذر حفظه')} ${failed}`);
          await client.invalidateQueries({ queryKey: ['question-bank', courseId] });
        })}>{label('Save valid questions to bank', 'حفظ الأسئلة الصالحة في البنك')}</Button>
        <Button disabled={!questions.length || busy} onClick={() => onApply(questions, false)}>{label('Add to quiz', 'إضافة للاختبار')}</Button>
        <Button disabled={!questions.length || busy} variant="outline" onClick={() => setReplace(true)}>{label('Replace selection', 'استبدال الأسئلة الحالية')}</Button>
      </div>
    </>}
    <ConfirmDialog dir={isAr ? 'rtl' : 'ltr'} open={replace} onOpenChange={setReplace}
      title={label('Replace the selected questions?', 'استبدال الأسئلة الحالية؟')}
      description={label('The valid imported rows will replace the questions in this editor.', 'الصفوف الصالحة ستحل محل الأسئلة الموجودة في المحرر.')}
      confirmLabel={label('Replace', 'استبدال')} cancelLabel={label('Cancel', 'إلغاء')} onConfirm={() => onApply(questions, true)} />
  </div>;
}
