'use client';

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, CheckCircle2, Database, Download, Eye, FileSpreadsheet, ImagePlus, ListChecks, ListFilter, ListOrdered, LoaderCircle, MoreVertical, Pencil, PencilLine, Plus, Replace, RotateCcw, Save, Search, Trash2, TriangleAlert, UploadCloud, UserRound, X, type LucideIcon } from 'lucide-react';
import { QUIZ_MARKS_ERROR } from '@student-portal/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { getApiErrorMessage } from '@/lib/api';
import {
  archiveBankQuestion, commitBankImport, deleteBankQuestion, downloadQuestionsTemplate, listBankQuestions, previewBankImport, restoreBankQuestion, saveBankQuestion, selectBankQuestions, uploadQuizImage,
  type BankImportOutcome, type BankImportPreview, type BankQuestion, type BankQuestionStatus, type QuestionType, type QuizQuestion,
} from '../../api';
import { emptyQuestion, invalidQuestion, QuestionEditor, QUIZ_MARKS_ERROR_AR } from './question-editor';
import { QuizRetryState } from '../quiz-retry-state';
import { QUIZ_DISMISS_CLASS } from '../quiz-action-styles';

function BankSelectionAction({ label, icon: Icon, disabled, dismiss = false, onClick }: {
  label: string; icon: LucideIcon; disabled: boolean; dismiss?: boolean; onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" size="icon" variant="outline" className={dismiss ? QUIZ_DISMISS_CLASS : undefined}
          aria-label={label} disabled={disabled} onClick={onClick}>
          <Icon aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

const importErrorsAr: Record<string, string> = {
  [QUIZ_MARKS_ERROR]: QUIZ_MARKS_ERROR_AR,
  'Use plain text or a value in cells with Excel errors or unsaved formula results.': 'حوّل خلية خطأ Excel أو المعادلة اللي نتيجتها مش محفوظة إلى نص أو قيمة.',
  'Enter the first two options (option_a and option_b)': 'اكتب نص أول اختيارين.',
  'Place each image in a question_image or option image column': 'حط الصورة في عمود صورة السؤال أو صورة الاختيار.',
  'An option image is attached to an empty option': 'الصورة مرتبطة باختيار فاضي. اكتب نص الاختيار أو شيل الصورة.',
  'Images are only allowed for multiple-choice questions': 'الصور متاحة لأسئلة الاختيار من متعدد.',
  'Use JPG, PNG, WebP, GIF, BMP or AVIF images': 'استخدم صورة JPG أو PNG أو WebP أو GIF أو BMP أو AVIF.',
  'Use one image per question or option cell': 'استخدم صورة واحدة لكل خلية صورة.',
  'Enter 2 to 4 distinct answer options': 'اكتب من اختيارين لأربعة اختيارات مختلفة.',
};

const bankQuestionTypes = {
  all: { icon: ListFilter, label: 'All types', labelAr: 'كل الأنواع' },
  mcq: { icon: ListOrdered, label: 'Multiple choice', labelAr: 'اختيار من متعدد' },
  true_false: { icon: ListChecks, label: 'True or false', labelAr: 'صح أم خطأ' },
};

const bankActionClass = 'flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm outline-none data-highlighted:bg-accent';

export function QuestionBankPicker({ courseId, isAdmin, isAr, onAdd, onUploading, capacity, excludeIds, selected, setSelected }: {
  courseId: string; isAdmin: boolean; isAr: boolean; onAdd: (questions: QuizQuestion[]) => boolean;
  capacity: number; excludeIds: string[];
  onUploading: (uploading: boolean) => void;
  selected: Record<string, BankQuestion>;
  setSelected: Dispatch<SetStateAction<Record<string, BankQuestion>>>;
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
  const [showSelected, setShowSelected] = useState(false);
  const [editing, setEditing] = useState<QuizQuestion>();
  const [editId, setEditId] = useState<string>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [archive, setArchive] = useState<BankQuestion>();
  const [permanent, setPermanent] = useState<BankQuestion>();
  const filters = { search: search || undefined, type: type === 'all' ? undefined : type, mine: onlyMine ? 1 as const : undefined, sort, status: bankStatus };
  const query = useQuery({
    queryKey: ['question-bank', courseId, filters, page],
    queryFn: () => listBankQuestions(courseId, { ...filters, page }),
  });
  const excluded = new Set(excludeIds);
  const selectedQuestions = Object.values(selected).filter((item) => !excluded.has(item._id));
  const pageQuestions = (query.data?.items ?? []).filter((item) => !excluded.has(item._id));
  const selectedOnPage = pageQuestions.filter((item) => selected[item._id]).length;
  const pageChecked = pageQuestions.length > 0 && selectedOnPage === pageQuestions.length;
  const pointsFormatter = new Intl.NumberFormat(isAr ? 'ar-EG' : 'en', { maximumFractionDigits: 2 });
  const dateFormatter = new Intl.DateTimeFormat(isAr ? 'ar-EG' : 'en-GB', { dateStyle: 'medium', timeZone: 'Africa/Cairo' });
  const selectionVersion = useRef(0);
  useEffect(() => {
    const version = selectionVersion;
    return () => { version.current++; };
  }, []);
  const resetPage = () => { selectionVersion.current++; setPage(1); setMessage(''); };

  function togglePage() {
    const pageIds = new Set(pageQuestions.map((item) => item._id));
    if (pageChecked) {
      setSelected((previous) => Object.fromEntries(Object.entries(previous).filter(([id]) => !pageIds.has(id))));
      setMessage('');
      return;
    }
    const remaining = capacity - selectedQuestions.length;
    if (pageQuestions.length - selectedOnPage > remaining) {
      setMessage(label(`${Math.max(0, remaining)} spaces left. Select fewer questions or clear some of the selection.`,
        `المتاح ${Math.max(0, remaining)} سؤال. حدّد أسئلة أقل أو ألغِ جزء من التحديد.`));
      return;
    }
    setSelected((previous) => ({ ...previous, ...Object.fromEntries(pageQuestions.map((item) => [item._id, item])) }));
    setMessage('');
  }

  async function mutate(work: () => Promise<void>, refresh = true) {
    setBusy(true);
    setMessage('');
    try {
      await work();
      if (refresh) await client.invalidateQueries({ queryKey: ['question-bank', courseId] });
    } catch (error) {
      setMessage(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function selectAllMatching() {
    return mutate(async () => {
      const remaining = capacity - selectedQuestions.length;
      if (remaining <= 0) {
        setMessage(label('No space left. Clear some selected questions to add more.', 'مفيش مساحة لأسئلة إضافية. ألغِ تحديد بعض الأسئلة علشان تضيف غيرها.'));
        return;
      }
      const version = selectionVersion.current;
      const skip = [...new Set([...excludeIds, ...selectedQuestions.map((item) => item._id)])];
      const result = await selectBankQuestions(courseId, filters, remaining, skip).catch((cause: unknown) => {
        if (version === selectionVersion.current) throw cause;
        return undefined;
      });
      if (!result || version !== selectionVersion.current) return;
      if (result.exceedsCapacity) {
        setMessage(label(`There are ${result.total} more matching questions and space for ${remaining}. Narrow the filters or select fewer questions.`, `فيه ${result.total} سؤال مطابق إضافي والمتاح ${remaining}. ضيّق الفلاتر أو حدّد أسئلة أقل.`));
        return;
      }
      setSelected((previous) => ({ ...previous, ...Object.fromEntries(result.items.map((item) => [item._id, item])) }));
    }, false);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label={label('Question status', 'حالة الأسئلة')}>
        <Button type="button" size="sm" variant={archived ? 'outline' : 'default'} aria-pressed={!archived}
          disabled={busy || uploading} onClick={() => { setBankStatus('active'); resetPage(); }}>
          <Database className="size-4" aria-hidden="true" />{label('Active questions', 'الأسئلة النشطة')}
        </Button>
        <Button type="button" size="sm" variant={archived ? 'default' : 'outline'} aria-pressed={archived}
          disabled={busy || uploading} onClick={() => { setBankStatus('archived'); resetPage(); setEditing(undefined); }}>
          <Archive className="size-4" aria-hidden="true" />{label('Archived questions', 'الأسئلة المؤرشفة')}
        </Button>
      </div>
      <div className="grid items-center gap-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <form onSubmit={(event) => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get('search');
          setSearch(typeof value === 'string' ? value.trim() : '');
          resetPage();
        }} className="flex min-w-0 gap-2">
          <Input name="search" className="min-w-0" aria-label={label('Search question text', 'ابحث بنص السؤال')} maxLength={100} placeholder={label('Search question text', 'ابحث بنص السؤال')} />
          <Button type="submit" variant="outline" className="shrink-0 whitespace-nowrap"><Search aria-hidden="true" />{label('Search', 'بحث')}</Button>
        </form>
        <Select value={type} onValueChange={(value) => { setType(value as typeof type); resetPage(); }}>
          <SelectTrigger className="min-w-44" aria-label={label('Question type', 'نوع السؤال')}><SelectValue /></SelectTrigger>
          <SelectContent dir={isAr ? 'rtl' : 'ltr'}>
            {Object.entries(bankQuestionTypes).map(([value, { icon: Icon, label: en, labelAr }]) => <SelectItem key={value} value={value}>
              <span className="inline-flex items-center gap-2"><Icon className="size-4 shrink-0" aria-hidden="true" />{label(en, labelAr)}</span>
            </SelectItem>)}
          </SelectContent>
        </Select>
        <Button variant="outline" className="md:justify-self-end" disabled={archived} onClick={() => {
          setEditing(emptyQuestion(type === 'true_false' ? type : 'mcq', crypto.randomUUID(), isAr));
          setEditId(undefined);
        }}><Plus className="size-4" aria-hidden />{label('New bank question', 'سؤال جديد في البنك')}</Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={onlyMine} onCheckedChange={(checked) => { setOnlyMine(checked === true); resetPage(); }} />
          {label('My questions', 'أسئلتي')}
        </label>
        <div className="w-full sm:w-auto sm:min-w-36">
          <Select value={sort} onValueChange={(value) => { setSort(value === 'oldest' ? 'oldest' : 'newest'); resetPage(); }}>
            <SelectTrigger aria-label={label('Sort questions', 'ترتيب الأسئلة')}><SelectValue /></SelectTrigger>
            <SelectContent dir={isAr ? 'rtl' : 'ltr'}>
              <SelectItem value="newest">{label('Newest first', 'الأحدث أولًا')}</SelectItem>
              <SelectItem value="oldest">{label('Oldest first', 'الأقدم أولًا')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      {archived && <p className="text-sm text-muted-foreground">
        {label('Archived questions are permanently removed after 45 days. Restore a question to cancel its removal.', 'الأسئلة المؤرشفة بتتحذف نهائيًا بعد ٤٥ يومًا. استرداد السؤال يلغي الحذف المجدول.')}
      </p>}
      {!archived && <div className="flex flex-wrap items-center gap-2">
        <TooltipProvider delayDuration={200}>
          <BankSelectionAction label={label('Select all matching questions', 'اختيار كل النتائج المطابقة')} icon={ListChecks}
            disabled={busy || query.isPending || !query.data?.total} onClick={() => void selectAllMatching()} />
          <BankSelectionAction label={label('View selection', 'عرض المحدد')} icon={Eye}
            disabled={!selectedQuestions.length} onClick={() => setShowSelected(true)} />
          <BankSelectionAction label={label('Clear selection', 'إلغاء التحديد')} icon={X} dismiss
            disabled={busy || !selectedQuestions.length} onClick={() => { setSelected({}); setMessage(''); }} />
        </TooltipProvider>
        <span role="status" className="text-sm text-muted-foreground">{label('Selected', 'المحدد')} <bdi className="font-semibold tabular-nums text-foreground">{pointsFormatter.format(selectedQuestions.length)}</bdi>
          {' · '}{label('On this page', 'في الصفحة')} <bdi className="tabular-nums">{pointsFormatter.format(selectedOnPage)}</bdi></span>
      </div>}
      {query.isPending && <div role="status" className="flex min-h-40 items-center justify-center gap-2 text-sm text-muted-foreground"><LoaderCircle aria-hidden="true" className="size-5 motion-safe:animate-spin" />{label('Loading questions…', 'جاري تحميل الأسئلة…')}</div>}
      {query.isError && <QuizRetryState isAr={isAr} message={getApiErrorMessage(query.error)}
        retrying={query.isFetching} onRetry={() => void query.refetch()} compact />}
      {query.data?.items.length === 0 && <p className="text-sm text-muted-foreground">{label('No matching questions.', 'لا توجد أسئلة مطابقة.')}</p>}
      {Boolean(query.data?.items.length) && <div className="overflow-hidden rounded-xl border border-border">
        {!archived && <div className="flex items-center gap-3 border-b border-border bg-muted/35 px-3 py-2">
          <label className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-sm font-medium">
            <Checkbox checked={pageChecked ? true : selectedOnPage > 0 ? 'indeterminate' : false} disabled={busy || !pageQuestions.length} onCheckedChange={togglePage} />
            {label('Select questions on this page', 'تحديد أسئلة الصفحة')}
          </label>
        </div>}
      <ul className="divide-y divide-border" aria-label={label('Question bank results', 'نتائج بنك الأسئلة')}>
        {query.data?.items.map((item) => {
          const alreadyAdded = excluded.has(item._id);
          const questionType = bankQuestionTypes[item.type];
          const TypeIcon = questionType.icon;
          const SourceIcon = item.source === 'excel' ? FileSpreadsheet : PencilLine;
          return <li key={item._id} data-selected={Boolean(selected[item._id]) || undefined}
            className="flex items-start gap-2.5 px-3 py-3 odd:bg-card/30 hover:bg-muted/30 data-[selected=true]:bg-primary/5 sm:items-center sm:gap-4">
            {!archived && <label className="flex min-h-10 min-w-8 shrink-0 items-center justify-center">
              <Checkbox disabled={busy || alreadyAdded || (!selected[item._id] && selectedQuestions.length >= capacity)} checked={!alreadyAdded && Boolean(selected[item._id])} aria-label={item.text} onCheckedChange={(checked) => {
                setSelected((previous) => {
                  const next = { ...previous };
                  if (checked) next[item._id] = item;
                  else delete next[item._id];
                  return next;
                });
              }} />
            </label>}
            <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
              <div className="min-w-0 space-y-1.5">
                <p className="text-sm font-medium leading-relaxed [overflow-wrap:anywhere]"><bdi>{item.text}</bdi></p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5"><UserRound aria-hidden="true" className="size-3.5 shrink-0" />
                    <span className="sr-only">{label('Added by', 'أضافه')}</span>
                    <bdi>{(isAr ? item.creatorNameAr || item.creatorNameEn : item.creatorNameEn || item.creatorNameAr) || label('Author unavailable', 'اسم صاحب السؤال غير متاح')}</bdi>
                  </span>
                  <span className="inline-flex items-center gap-1.5"><SourceIcon aria-hidden="true" className="size-3.5" />{item.source === 'excel' ? <bdi>Excel</bdi> : label('Manual entry', 'إدخال يدوي')}</span>
                  {archived && item.purgeAt && <span>{label('Scheduled deletion', 'موعد الحذف')} <time dateTime={item.purgeAt}>{dateFormatter.format(new Date(item.purgeAt))}</time></span>}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                <span className={`inline-flex items-center gap-1.5 rounded-squircle px-2 py-1 text-xs font-semibold ${item.type === 'mcq' ? 'bg-primary/10 text-primary' : 'bg-violet-500/10 text-violet-300 [html[data-theme=light]_&]:text-violet-800'}`}>
                  <TypeIcon aria-hidden="true" className="size-3.5" /><bdi aria-hidden="true">{item.type === 'mcq' ? 'MCQ' : 'TF'}</bdi>
                  <span className="sr-only">{label(questionType.label, questionType.labelAr)}</span>
                </span>
                <span className="rounded-squircle border border-border bg-muted/35 px-2 py-1 text-xs font-semibold tabular-nums"><bdi>{pointsFormatter.format(item.points)}</bdi> {label('pts', 'درجة')}</span>
                {!archived && alreadyAdded && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><CheckCircle2 className="size-3.5" aria-hidden="true" />{label('In this quiz', 'مضاف للكويز')}</span>}
              </div>
            </div>
            {(item.canEdit || isAdmin) && <DropdownMenu.Root dir={isAr ? 'rtl' : 'ltr'}>
              <DropdownMenu.Trigger asChild>
                <Button type="button" size="icon" variant="ghost" className="size-10 shrink-0" aria-label={label('Question actions', 'إجراءات السؤال')} disabled={busy}>
                  <MoreVertical aria-hidden="true" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content align="end" sideOffset={4}
                  className="z-50 min-w-44 rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg"
                  onCloseAutoFocus={(event) => { if (editing || archive || permanent) event.preventDefault(); }}>
                  {item.canEdit && archived && <DropdownMenu.Item className={bankActionClass} onSelect={() => void mutate(async () => {
                    await restoreBankQuestion(courseId, item._id);
                    if (page > 1 && query.data?.items.length === 1) setPage(page - 1);
                    setMessage(label('Question restored.', 'تم استرداد السؤال.'));
                  })}><RotateCcw className="size-4" aria-hidden="true" />{label('Restore question', 'استرداد السؤال')}</DropdownMenu.Item>}
                  {item.canEdit && !archived && <>
                    <DropdownMenu.Item className={bankActionClass} onSelect={() => {
                      setMessage('');
                      setEditing({ ...item, id: item._id });
                      setEditId(item._id);
                    }}><Pencil className="size-4" aria-hidden="true" />{label('Edit bank question', 'تعديل سؤال البنك')}</DropdownMenu.Item>
                    <DropdownMenu.Item className={bankActionClass} onSelect={() => setArchive(item)}>
                      <Archive className="size-4" aria-hidden="true" />{label('Archive question', 'أرشفة السؤال')}
                    </DropdownMenu.Item>
                  </>}
                  {isAdmin && <>
                    {item.canEdit && <DropdownMenu.Separator className="my-1 h-px bg-border" />}
                    <DropdownMenu.Item className={`${bankActionClass} text-destructive`} onSelect={() => setPermanent(item)}>
                      <Trash2 className="size-4" aria-hidden="true" />{label('Permanently delete question', 'حذف السؤال نهائيًا')}
                    </DropdownMenu.Item>
                  </>}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>}
          </li>;
        })}
      </ul>
      </div>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>{label('Previous', 'السابق')}</Button>
          <bdi dir="ltr" className="text-xs tabular-nums">{pointsFormatter.format(page)} / {pointsFormatter.format(Math.max(1, query.data?.totalPages ?? 1))}</bdi>
          <Button variant="outline" disabled={page >= (query.data?.totalPages ?? 1)} onClick={() => setPage(page + 1)}>{label('Next', 'التالي')}</Button>
        </div>
        {!archived && <Button disabled={busy || !selectedQuestions.length || selectedQuestions.length > capacity} onClick={() => {
          if (onAdd(selectedQuestions.map((question) => ({
            id: crypto.randomUUID(), bankQuestionId: question._id, type: question.type, text: question.text,
            options: question.options, points: question.points, correctOptionIndex: question.correctOptionIndex,
            explanation: question.explanation, imageId: question.imageId, optionImages: question.optionImages, source: question.source,
          })))) setSelected({});
        }}>{label('Add selected to quiz', 'إضافة المحدد للاختبار')} ({selectedQuestions.length})</Button>}
      </div>
      <Dialog open={showSelected && !archived} onOpenChange={setShowSelected}>
        <DialogContent dir={isAr ? 'rtl' : 'ltr'} className="max-h-[85dvh] max-w-lg overflow-y-auto" closeButtonClassName={QUIZ_DISMISS_CLASS}>
          <DialogHeader>
            <DialogTitle>{label('Selected bank questions', 'أسئلة البنك المحددة')}</DialogTitle>
            <DialogDescription>{label('Your selection includes questions from all pages and filters.', 'التحديد بيشمل الأسئلة من كل الصفحات والفلاتر.')}</DialogDescription>
          </DialogHeader>
          {selectedQuestions.length ? <ul className="divide-y divide-border">
            {selectedQuestions.map((item) => <li key={item._id} className="flex min-w-0 items-center gap-2 py-2 text-sm">
              <bdi className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item.text}</bdi>
              <Button type="button" variant="ghost" size="icon" disabled={busy} className={`shrink-0 ${QUIZ_DISMISS_CLASS}`}
                aria-label={`${label('Deselect', 'إلغاء تحديد')} ${item.text}`}
                onClick={() => setSelected((previous) => { const next = { ...previous }; delete next[item._id]; return next; })}>
                <X aria-hidden="true" />
              </Button>
            </li>)}
          </ul> : <p className="text-sm text-muted-foreground">{label('No selected questions.', 'مفيش أسئلة محددة.')}</p>}
        </DialogContent>
      </Dialog>
      <Dialog open={!archived && Boolean(editing)} onOpenChange={(open) => { if (!open && !uploading && !busy) setEditing(undefined); }}>
        {editing && <DialogContent dir={isAr ? 'rtl' : 'ltr'} className="max-h-[90vh] max-w-3xl overflow-y-auto" closeButtonClassName={QUIZ_DISMISS_CLASS}>
          <DialogHeader>
            <DialogTitle>{editId ? label('Edit bank question', 'تعديل سؤال البنك') : label('New bank question', 'سؤال جديد في البنك')}</DialogTitle>
            <DialogDescription>{label('Saved quizzes keep their original question content.', 'الكويزات المحفوظة بتحتفظ بمحتوى السؤال الأصلي.')}</DialogDescription>
          </DialogHeader>
          {!editId && <Select value={editing.type} onValueChange={(value) => setEditing(emptyQuestion(value as QuestionType, editing.id, isAr))}>
            <SelectTrigger aria-label={label('Question type', 'نوع السؤال')}><SelectValue /></SelectTrigger>
            <SelectContent dir={isAr ? 'rtl' : 'ltr'}>
              <SelectItem value="mcq">{label('Multiple choice', 'اختيار من متعدد')}</SelectItem>
              <SelectItem value="true_false">{label('True or false', 'صح أم خطأ')}</SelectItem>
            </SelectContent>
          </Select>}
          <QuestionEditor key={`${editing.id}:${editing.type}`} question={editing} courseId={courseId} isAr={isAr} onChange={setEditing} onUploading={(value) => {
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
          {message && <p role="status" className="text-sm">{message}</p>}
        </DialogContent>}
      </Dialog>
      {!editing && message && <p role="status" className="text-sm">{message}</p>}
      <ConfirmDialog dir={isAr ? 'rtl' : 'ltr'} open={Boolean(permanent)} onOpenChange={(open) => { if (!open) setPermanent(undefined); }}
        title={label('Permanently delete question?', 'حذف السؤال نهائيًا؟')}
        description={label('The question will be removed from the bank. Copies saved in quizzes remain available.', 'السؤال هيتحذف من البنك نهائيًا. النسخ المحفوظة داخل الكويزات هتفضل متاحة.')}
        confirmLabel={label('Delete permanently', 'حذف نهائي')} cancelLabel={label('Cancel', 'إلغاء')}
        onConfirm={() => {
          if (!permanent) return;
          const id = permanent._id;
          void mutate(async () => {
            await deleteBankQuestion(courseId, id);
            setSelected((current) => { const next = { ...current }; delete next[id]; return next; });
            if (page > 1 && query.data?.items.length === 1) setPage(page - 1);
            setMessage(label('Question deleted.', 'تم حذف السؤال.'));
          });
        }} />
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
  const [outcomes, setOutcomes] = useState<Record<string, BankImportOutcome>>({});
  const [error, setError] = useState<{ message: string; onRetry?: () => void }>();
  const [bankIds, setBankIds] = useState<Record<string, string>>({});
  const fileInput = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const uploaded = useRef(new Map<string, string>());
  const client = useQueryClient();
  const rows = preview?.rows ?? [];
  const applicable = rows.filter((row) => !row.duplicateInFile && !(outcomes[row.question.id]?.archived ?? row.archived));
  const results = Object.values(outcomes);
  const failures = results.filter((result) => result.error);
  const pendingBankRows = rows.filter((row) => !outcomes[row.question.id]);

  async function run(action: NonNullable<typeof operation>, work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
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

  async function materializeQuestions(selectedRows: typeof rows, onError?: (failure: BankImportOutcome) => void) {
    const questions: QuizQuestion[] = [];
    const imageCount = selectedRows.reduce((count, row) => count + (row.images?.length ?? 0), 0);
    let completed = 0;
    if (imageCount) setImageProgress(0);
    for (const { question, rowNum, images } of selectedRows) {
      const next = { ...question, bankQuestionId: bankIds[question.id] };
      try {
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
      } catch (cause) {
        if (!onError) throw cause;
        onError({ id: question.id, error: getApiErrorMessage(cause) });
      }
    }
    return questions;
  }

  function apply(replace: boolean) {
    void run('apply', async () => onApply(await materializeQuestions(applicable), replace));
  }

  function saveToBank(retry: boolean) {
    const selectedRows = retry ? rows.filter((row) => outcomes[row.question.id]?.error && !outcomes[row.question.id]?.archived) : pendingBankRows;
    void run('bank', async () => {
      const failures: BankImportOutcome[] = [];
      const questions = await materializeQuestions(selectedRows, (failure) => failures.push(failure));
      const saved = (questions.length ? await commitBankImport(courseId, questions) : []).map((result) => result.archived
        ? { ...result, error: label('This question is archived. Restore it from the bank to reuse it.', 'السؤال مؤرشف. استرده من البنك علشان تستخدمه.') }
        : result);
      setOutcomes((previous) => ({ ...previous, ...Object.fromEntries([...saved, ...failures].map((result) => [result.id, result])) }));
      setBankIds((previous) => ({ ...previous, ...Object.fromEntries(saved.flatMap((result) => result.bankQuestionId && !result.archived ? [[result.id, result.bankQuestionId]] : [])) }));
      await client.invalidateQueries({ queryKey: ['question-bank', courseId] });
    });
  }

  function clearFile() {
    setFile(undefined);
    setPreview(undefined);
    uploaded.current.clear();
    setBankIds({});
    setOutcomes({});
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
      {file && !operation && <Button type="button" variant="ghost" size="icon" className={`absolute end-2 top-2 ${QUIZ_DISMISS_CLASS}`}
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
              {preview.rows.map(({ question, rowNum, duplicate, duplicateInFile, inBank, archived, images }) => <tr key={question.id}>
                <td className="p-2 align-top tabular-nums">{rowNum}</td>
                <td className="min-w-0 break-words p-2"><p className="font-medium"><bdi>{question.text}</bdi></p>
                  {duplicate && <p className="text-xs text-amber-600 dark:text-amber-400">{[
                    duplicateInFile && label('Repeated in this file', 'مكرر داخل الملف'),
                    (outcomes[question.id]?.archived ?? archived)
                      ? label('Archived in the bank. Restore it to reuse it.', 'مؤرشف في البنك. استرده لاستخدامه.')
                      : inBank && label('Already in the bank', 'موجود في البنك'),
                  ].filter(Boolean).join(' · ') || label('Duplicate', 'مكرر')}</p>}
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
        <Button disabled={!applicable.length || Boolean(operation)} onClick={() => apply(false)}><Plus className="size-4" aria-hidden="true" />{label('Add to quiz', 'إضافة للكويز')}</Button>
        <Button disabled={!applicable.length || Boolean(operation)} variant="outline" onClick={() => setReplace(true)}><Replace className="size-4" aria-hidden="true" />{label('Replace selection', 'استبدال الأسئلة')}</Button>
        <Button disabled={!pendingBankRows.length || Boolean(operation)} variant="outline" onClick={() => saveToBank(false)}><Database className="size-4" aria-hidden="true" />{label('Save to bank', 'حفظ في البنك')}</Button>
      </div>
      {results.length > 0 && <section className="space-y-3 rounded-xl border border-border p-3" aria-label={label('Bank save results', 'نتيجة الحفظ في البنك')}>
        <div className="flex flex-wrap gap-2" role="status">
          {[
            { title: label('New', 'جديد'), count: results.filter((result) => !result.error && !result.duplicate).length, icon: CheckCircle2, tone: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
            { title: label('Reused', 'معاد استخدامه'), count: results.filter((result) => !result.error && result.duplicate).length, icon: Replace, tone: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300' },
            { title: label('Failed', 'تعذّر حفظه'), count: failures.length, icon: TriangleAlert, tone: 'border-destructive/30 bg-destructive/10 text-destructive' },
          ].map(({ title, count, icon: Icon, tone }) => <span key={title} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${tone}`}>
            <Icon className="size-4" aria-hidden="true" />{title} <bdi className="font-semibold tabular-nums">{count}</bdi>
          </span>)}
        </div>
        {failures.length > 0 && <>
          <ul className="max-h-40 space-y-1 overflow-auto text-sm text-destructive" tabIndex={0}>
            {rows.map(({ question, rowNum }) => {
              const reason = outcomes[question.id]?.error;
              return reason && <li key={question.id}><bdi className="font-semibold">{label('Row', 'الصف')} {rowNum}</bdi> · <bdi>{isAr ? importErrorsAr[reason] ?? reason : reason}</bdi></li>;
            })}
          </ul>
          {failures.some((result) => !result.archived) && <Button variant="outline" size="sm" disabled={Boolean(operation)} onClick={() => saveToBank(true)}>
            <RotateCcw className="size-4" aria-hidden="true" />{label('Retry failed rows', 'إعادة محاولة الصفوف المتعثرة')}
          </Button>}
        </>}
      </section>}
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
