'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale } from 'next-intl';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown, ArrowUp, Check, ClipboardList, Copy, Database, Eye, FileSpreadsheet,
  Plus, Save, Send, SlidersHorizontal, Trash2, Undo2,
} from 'lucide-react';
import { PERMISSIONS, type QuizReleaseMode } from '@student-portal/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DateTimePicker } from '@/components/ui/date-time-picker';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useHydrated } from '@/hooks/use-hydrated';
import { getApiErrorMessage } from '@/lib/api';
import { cairoDateTimeToIso, toCairoDateTimeLocal } from '@/lib/cairo-time';
import { useAuth } from '@/providers/auth-provider';
import {
  bankImagePath, getQuiz, getQuizCourseOptions, saveBuilderDraft,
  type QuizDeliveryQuota, type QuizDraftPayload, type QuizItem, type QuizQuestion,
} from '../../api';
import { ProtectedQuestionImage } from '../protected-question-image';
import { QuizReleaseControls } from '../quiz-release-controls';
import { QuizSections } from '../quiz-sections';
import { emptyQuestion, invalidQuestion, MARKS, QuestionEditor } from './question-editor';
import { ExcelImportPreview, QuestionBankPicker } from './question-sources';

const TYPES = ['mcq', 'true_false'] as const;

type BuilderDraft = {
  courseId: string; title: string; description: string; questions: QuizQuestion[];
  startsAt: string; endsAt: string; durationMinutes: number; allowResume: boolean;
  randomizeQuestions: boolean; deliveryQuotas: QuizDeliveryQuota[];
  resultsReleaseMode: QuizReleaseMode; reviewReleaseMode: QuizReleaseMode;
  publishResults: boolean; allowReview: boolean;
};

type Recovery = { draft: BuilderDraft; key: string; revision?: number; quizId?: string };

function makeDraft(courseId: string, quiz?: QuizItem): BuilderDraft {
  const defaultStart = new Date(Date.now() + 15 * 60_000);
  const defaultEnd = new Date(Date.now() + 24 * 60 * 60_000);
  return {
    courseId: quiz?.courseId ?? courseId, title: quiz?.title ?? '', description: quiz?.description ?? '',
    questions: quiz?.questions ?? [],
    startsAt: toCairoDateTimeLocal(quiz ? quiz.startsAt : defaultStart),
    endsAt: toCairoDateTimeLocal(quiz ? quiz.endsAt : defaultEnd),
    durationMinutes: quiz?.durationMinutes ?? 15, allowResume: quiz?.allowResume ?? true,
    randomizeQuestions: quiz?.randomizeQuestions ?? false,
    deliveryQuotas: quiz?.deliveryQuotas ?? [],
    resultsReleaseMode: quiz?.resultsReleaseMode ?? 'after_close', reviewReleaseMode: quiz?.reviewReleaseMode ?? 'manual',
    publishResults: quiz?.publishResults ?? false, allowReview: quiz?.allowReview ?? false,
  };
}

function readRecovery(key: string): Recovery | undefined {
  try {
    const value = localStorage.getItem(key);
    if (!value) return undefined;
    const saved = JSON.parse(value) as Recovery;
    return saved.draft && typeof saved.key === 'string' && Array.isArray(saved.draft.questions) ? saved : undefined;
  } catch {
    return undefined;
  }
}

function readLegacyDraft(userId: string, initialCourseId: string): Recovery | undefined {
  try {
    const value = localStorage.getItem(`portal_quiz_creator_draft_${userId}`);
    if (!value) return undefined;
    const legacy = JSON.parse(value) as Partial<QuizItem>;
    if (!Array.isArray(legacy.questions)) return undefined;
    return {
      key: crypto.randomUUID(),
      draft: {
        ...makeDraft(initialCourseId, { ...legacy, startsAt: undefined, endsAt: undefined } as QuizItem),
        courseId: legacy.courseId || initialCourseId,
        startsAt: legacy.startsAt ?? '', endsAt: legacy.endsAt ?? '',
        questions: legacy.questions,
      },
    };
  } catch { return undefined; }
}

export function QuizBuilder({ quizId, initialCourseId = '' }: { quizId?: string; initialCourseId?: string }) {
  const { user } = useAuth();
  const locale = useLocale();
  const isAr = locale === 'ar';
  const hydrated = useHydrated();
  const permitted = user?.role === 'admin' || Boolean(user?.permissions?.includes(PERMISSIONS.QUIZZES_WRITE));
  const quiz = useQuery({
    queryKey: ['quiz-builder', user?._id, quizId],
    queryFn: () => getQuiz(quizId!),
    enabled: Boolean(quizId && permitted),
    refetchOnWindowFocus: false,
  });
  const courses = useQuery({
    queryKey: ['quiz-course-options', user?._id, user?.role],
    queryFn: () => getQuizCourseOptions(user?.role),
    enabled: Boolean(user?._id && permitted),
  });
  if (!hydrated) return null;
  if (!permitted || (quiz.data && (!quiz.data.canEdit || quiz.data.presentationVersion !== 2))) {
    return <p role="alert">{isAr ? 'لا يمكنك تعديل هذا الاختبار من هذا المحرر.' : 'You cannot edit this quiz in this builder.'}</p>;
  }
  if (quiz.isError || courses.isError) {
    return <div role="alert">{getApiErrorMessage(quiz.error ?? courses.error)} <Button variant="outline" onClick={() => {
      if (quizId) void quiz.refetch();
      void courses.refetch();
    }}>{isAr ? 'إعادة المحاولة' : 'Retry'}</Button></div>;
  }
  if ((quizId && !quiz.data) || !courses.data || !user) {
    return <p role="status">{isAr ? 'جاري تحميل المحرر…' : 'Loading builder…'}</p>;
  }
  return <BuilderForm key={quizId ?? 'new'} quiz={quiz.data} initialCourseId={initialCourseId} courses={courses.data} userId={user._id} />;
}

function BuilderForm({ quiz, userId, initialCourseId, courses }: {
  quiz?: QuizItem; userId: string; initialCourseId: string;
  courses: Awaited<ReturnType<typeof getQuizCourseOptions>>;
}) {
  const locale = useLocale();
  const isAr = locale === 'ar';
  const label = (en: string, ar: string) => isAr ? ar : en;
  const router = useRouter();
  const client = useQueryClient();
  const returnPath = `/${locale}/admin/quizzes`;
  const locked = Boolean(quiz?.publishedAt);
  const [draft, setDraft] = useState(() => makeDraft(initialCourseId, quiz));
  const storageKey = `quiz-builder-v2:${userId}:${quiz?._id ?? 'new'}`;
  const [recovery, setRecovery] = useState(() => locked ? undefined :
    readRecovery(storageKey) ?? (!quiz ? readLegacyDraft(userId, initialCourseId) : undefined));
  const [draftKey, setDraftKey] = useState(() => quiz?.draftKey ?? recovery?.key ?? crypto.randomUUID());
  const [server, setServer] = useState(quiz);
  const [dirty, setDirty] = useState(false);
  const [step, setStep] = useState(locked ? 3 : 0);
  const [source, setSource] = useState<'manual' | 'excel' | 'bank'>('manual');
  const [selectedId, setSelectedId] = useState('');
  const [removed, setRemoved] = useState<{ question: QuizQuestion; index: number }>();
  const [uploading, setUploading] = useState(false);
  const [status, setStatus] = useState<'unsaved' | 'saving' | 'saved' | 'error'>(quiz ? 'saved' : 'unsaved');
  const [error, setError] = useState('');
  const [publishOpen, setPublishOpen] = useState(false);
  const [leave, setLeave] = useState(false);
  const [courseChange, setCourseChange] = useState('');
  const inFlight = useRef(false);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => {
    if (!dirty || locked || recovery) return;
    try { localStorage.setItem(storageKey, JSON.stringify({ draft, key: draftKey, revision: server?.revision, quizId: server?._id })); }
    catch { /* The server draft can still be saved. */ }
  }, [dirty, draft, draftKey, locked, recovery, server?._id, server?.revision, storageKey]);

  function change(values: Partial<BuilderDraft>) {
    setDraft((previous) => ({ ...previous, ...values }));
    setDirty(true);
    setStatus('unsaved');
    setError('');
  }

  const steps = [
    { title: label('Basics', 'البيانات الأساسية'), icon: ClipboardList },
    { title: label('Questions', 'الأسئلة'), icon: Database },
    { title: label('Settings', 'الإعدادات'), icon: SlidersHorizontal },
    { title: label('Preview & publish', 'المعاينة والنشر'), icon: Eye },
  ];
  const question = draft.questions.find((item) => item.id === selectedId) ?? draft.questions[0];
  const questionIndex = draft.questions.findIndex((item) => item.id === question?.id);
  const course = courses.find((item) => item._id === draft.courseId);
  const startsAt = cairoDateTimeToIso(draft.startsAt) || null;
  const endsAt = cairoDateTimeToIso(draft.endsAt) || null;
  const quotaCount = (type: QuizQuestion['type'], points: number) =>
    draft.deliveryQuotas.find((quota) => quota.type === type && quota.points === points)?.count ?? 0;
  const pool = (type: QuizQuestion['type'], points: number) => draft.questions.filter((item) => item.type === type && item.points === points);
  const delivered = draft.randomizeQuestions
    ? TYPES.flatMap((type) => MARKS.flatMap((points) => pool(type, points).slice(0, quotaCount(type, points))))
    : draft.questions;
  const counts = TYPES.map((type) => draft.randomizeQuestions
    ? MARKS.reduce((count, points) => count + quotaCount(type, points), 0)
    : draft.questions.filter((item) => item.type === type).length);
  const totalCount = counts[0] + counts[1];
  const marks = draft.randomizeQuestions
    ? draft.deliveryQuotas.reduce((sum, quota) => sum + quota.count * quota.points, 0)
    : draft.questions.reduce((sum, item) => sum + item.points, 0);
  const warnings = [
    ...(!draft.title.trim() || !draft.courseId ? [{ step: 0, message: label('Choose a course and enter the quiz title.', 'اختر مقررًا وأدخل عنوان الاختبار.') }] : []),
    ...(draft.questions.some(invalidQuestion) ? [{ step: 1, message: label('Complete every question and select its correct answer.', 'أكمل كل سؤال وحدد إجابته الصحيحة.') }] : []),
    ...(!counts[0] || !counts[1] || totalCount > 50 ? [{ step: 2, message: label('Deliver 2–50 questions with both question types.', 'حدّد من سؤالين إلى ٥٠ سؤالًا من النوعين.') }] : []),
    ...(draft.randomizeQuestions && draft.deliveryQuotas.some((quota) => quota.count > pool(quota.type, quota.points).length)
      ? [{ step: 2, message: label('One or more quotas exceed the available questions.', 'عدد الأسئلة المتاح أقل من المطلوب في بعض الفئات.') }] : []),
    ...((draft.resultsReleaseMode === 'after_close' || draft.reviewReleaseMode === 'after_close') && !endsAt
      ? [{ step: 2, message: label('Set a closing time for automatic release.', 'حدّد وقت الإغلاق للنشر التلقائي.') }] : []),
    ...(!draft.durationMinutes || draft.durationMinutes > 180 || (startsAt && endsAt && Date.parse(endsAt) - Date.parse(startsAt) < draft.durationMinutes * 60000)
      ? [{ step: 2, message: label('The availability window must fit the quiz duration.', 'نافذة الإتاحة لازم تكفي مدة الاختبار.') }] : []),
  ];

  function append(questions: QuizQuestion[], replace = false) {
    const base = replace ? [] : draft.questions;
    const knownIds = new Set(base.flatMap((item) => [item.id, ...(item.bankQuestionId ? [item.bankQuestionId] : [])]));
    const newQuestions = questions.filter((item) => {
      const identity = item.bankQuestionId ?? item.id;
      if (knownIds.has(identity)) return false;
      knownIds.add(identity);
      return true;
    });
    change({ questions: [...base, ...newQuestions].slice(0, 500) });
    setSelectedId(newQuestions[0]?.id ?? base[0]?.id ?? '');
    setSource('manual');
  }

  function moveQuestion(direction: number) {
    if (!question) return;
    const section = draft.questions.filter((item) => item.type === question.type);
    const sibling = section[section.findIndex((item) => item.id === question.id) + direction];
    if (!sibling) return;
    const destination = draft.questions.indexOf(sibling);
    const questions = [...draft.questions];
    [questions[questionIndex], questions[destination]] = [questions[destination], questions[questionIndex]];
    change({ questions });
  }

  async function save(publish: boolean) {
    if (inFlight.current || uploading) return;
    if (!draft.courseId) {
      setError(label('Choose a course before saving.', 'اختر المقرر قبل الحفظ.'));
      setStep(0);
      return;
    }
    if (publish && warnings.length) {
      setError(warnings[0].message);
      setStep(warnings[0].step);
      return;
    }
    if (publish && !startsAt && endsAt && Date.parse(endsAt) - Date.now() < draft.durationMinutes * 60000) {
      setError(label('The remaining time before closing is shorter than the quiz duration.', 'الوقت المتبقي قبل الإغلاق أقصر من مدة الاختبار.'));
      setStep(2);
      return;
    }
    inFlight.current = true;
    setStatus('saving');
    setError('');
    const release = {
      resultsReleaseMode: draft.resultsReleaseMode, reviewReleaseMode: draft.reviewReleaseMode,
      publishResults: draft.publishResults, allowReview: draft.allowReview,
    };
    const payload: QuizDraftPayload = locked ? release : {
      ...draft, ...release, startsAt, endsAt, durationMinutes: draft.durationMinutes || 15,
    };
    try {
      let saved = server;
      if (!saved) {
        saved = await saveBuilderDraft({ ...payload, draftKey, presentationVersion: 2, isPublished: false });
        setServer(saved);
        if (saved.revision !== 0) {
          throw new Error(label('This draft already exists. Open its saved version before editing.', 'المسودة موجودة بالفعل. افتح النسخة المحفوظة قبل التعديل.'));
        }
      } else {
        saved = await saveBuilderDraft({ ...payload, revision: saved.revision }, saved._id);
      }
      setServer(saved);
      if (publish) saved = await saveBuilderDraft({ revision: saved.revision, isPublished: true }, saved._id);
      setServer(saved);
      setDraft(makeDraft(initialCourseId, saved));
      setDirty(false);
      setStatus('saved');
      try {
        localStorage.removeItem(storageKey);
        if (!quiz) localStorage.removeItem(`portal_quiz_creator_draft_${userId}`);
      } catch { /* Server save already succeeded. */ }
      client.setQueryData(['quiz-builder', userId, saved._id], saved);
      void client.invalidateQueries({ queryKey: ['admin-quizzes'] });
      if (publish) router.push(returnPath);
      else if (!quiz) router.replace(`${returnPath}/${saved._id}/edit`);
    } catch (cause) {
      setError(getApiErrorMessage(cause));
      setStatus('error');
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <main dir={isAr ? 'rtl' : 'ltr'} className="mx-auto max-w-7xl space-y-5 pb-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Button variant="ghost" className="mb-2 -ms-3" onClick={() => dirty ? setLeave(true) : router.push(returnPath)}>{label('Back to quizzes', 'العودة للاختبارات')}</Button>
          <h1 className="text-2xl font-semibold tracking-tight">{label('Quiz Builder', 'محرر الاختبارات')}</h1>
          {draft.title && <p className="mt-1 text-sm text-muted-foreground">{draft.title}</p>}
        </div>
        <p role="status" className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
          {locked ? label('Published assessment', 'اختبار منشور') : status === 'saving' ? label('Saving…', 'جاري الحفظ…') :
            status === 'saved' ? label('Draft saved', 'تم حفظ المسودة') : status === 'error' ? label('Save failed', 'تعذّر الحفظ') : label('Unsaved draft', 'مسودة غير محفوظة')}
        </p>
      </header>
      {recovery && <div className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/30 p-3 text-sm">
        <p className="flex-1">{recovery.revision === quiz?.revision
          ? label('An unsaved local draft is available.', 'فيه مسودة محلية غير محفوظة.')
          : label('A local copy and a newer server revision are available. The saved version is open.', 'فيه نسخة محلية ونسخة أحدث على الخادم. النسخة المحفوظة هي المفتوحة.')}</p>
        {recovery.revision === quiz?.revision && <Button size="sm" variant="outline" onClick={() => {
          setDraft(recovery.draft); setDraftKey(recovery.key); setDirty(true); setStatus('unsaved'); setRecovery(undefined);
        }}>{label('Recover draft', 'استرجاع المسودة')}</Button>}
        {recovery.quizId && !quiz && <Button size="sm" variant="outline" onClick={() => {
          try { localStorage.setItem(`quiz-builder-v2:${userId}:${recovery.quizId}`, JSON.stringify(recovery)); } catch { /* Open the server copy. */ }
          router.replace(`${returnPath}/${recovery.quizId}/edit`);
        }}>{label('Open saved draft', 'فتح المسودة المحفوظة')}</Button>}
        <Button size="sm" variant="ghost" onClick={() => { localStorage.removeItem(storageKey); setRecovery(undefined); }}>{label('Discard local copy', 'تجاهل النسخة المحلية')}</Button>
      </div>}
      <nav aria-label={label('Builder steps', 'خطوات إعداد الاختبار')} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {steps.map(({ title, icon: Icon }, index) => (
          <Button key={title} variant={step === index ? 'default' : 'outline'} aria-current={step === index ? 'step' : undefined}
            className="h-auto min-h-11 justify-start whitespace-normal text-start" disabled={(locked && index < 2) || uploading || status === 'saving'}
            onClick={() => setStep(index)}><Icon className="size-4 shrink-0" aria-hidden />{title}</Button>
        ))}
      </nav>
      {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      <fieldset disabled={status === 'saving'} className="min-w-0">
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
          <section className="min-w-0 space-y-5 rounded-2xl border border-border bg-card p-4 sm:p-6">
            {step === 0 && <div className="space-y-4">
              <label className="block space-y-1.5 text-sm font-medium">
                <span id="quiz-builder-course">{label('Course', 'المقرر')}</span>
                <Select value={draft.courseId} disabled={Boolean(server)} onValueChange={(courseId) => {
                  if (draft.questions.length) setCourseChange(courseId);
                  else change({ courseId });
                }}>
                  <SelectTrigger aria-labelledby="quiz-builder-course"><SelectValue placeholder={label('Choose a course', 'اختر مقررًا')} /></SelectTrigger>
                  <SelectContent dir={isAr ? 'rtl' : 'ltr'}>{courses.map((item) => <SelectItem key={item._id} value={item._id}>{item.code} · {isAr ? item.nameAr || item.name : item.name}</SelectItem>)}</SelectContent>
                </Select>
              </label>
              <label className="block space-y-1.5 text-sm font-medium"><span>{label('Quiz title', 'عنوان الاختبار')}</span><Input value={draft.title} maxLength={250} onChange={(event) => change({ title: event.target.value })} /></label>
              <label className="block space-y-1.5 text-sm font-medium"><span>{label('Description (optional)', 'الوصف (اختياري)')}</span><Textarea value={draft.description} onChange={(event) => change({ description: event.target.value })} /></label>
            </div>}
            {step === 1 && (!draft.courseId ? <Button variant="outline" onClick={() => setStep(0)}>{label('Choose a course first', 'اختر المقرر أولًا')}</Button> : <>
              <div className="flex flex-wrap gap-2">
                {([
                  ['manual', label('Manual entry', 'إدخال يدوي'), Plus],
                  ['excel', label('Excel / CSV', 'Excel / CSV'), FileSpreadsheet],
                  ['bank', label('Question bank', 'بنك الأسئلة'), Database],
                ] as const).map(([mode, text, Icon]) => <Button key={mode} aria-pressed={source === mode} disabled={uploading}
                  variant={source === mode ? 'default' : 'outline'} onClick={() => setSource(mode)}>
                  <Icon className="size-4" aria-hidden />{text}
                </Button>)}
              </div>
              {source === 'excel' && <ExcelImportPreview courseId={draft.courseId} isAr={isAr} onApply={append} />}
              {source === 'bank' && <QuestionBankPicker courseId={draft.courseId} userId={userId} isAr={isAr} onAdd={append} />}
              {source === 'manual' && <div className="grid gap-4 xl:grid-cols-[minmax(11rem,0.65fr)_minmax(0,1fr)]">
                <div className="space-y-3 rounded-xl border border-border p-3">
                  {TYPES.map((type, index) => (
                    <section key={type} className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-sm font-semibold">{type === 'mcq' ? label('Multiple choice', 'اختيار من متعدد') : label('True or false', 'صح أم خطأ')}</h2>
                        <Button size="icon" variant="ghost" title={label('Add question', 'إضافة سؤال')} aria-label={type === 'mcq' ? label('Add MCQ', 'إضافة اختيار من متعدد') : label('Add true or false', 'إضافة صح أو خطأ')} disabled={uploading || draft.questions.length >= 500}
                          onClick={() => append([emptyQuestion(type, crypto.randomUUID(), isAr)])}><Plus className="size-4" aria-hidden /></Button>
                      </div>
                      <div className="max-h-64 space-y-1 overflow-y-auto">
                        {draft.questions.filter((item) => item.type === type).map((item, i) => (
                          <Button key={item.id} variant={item.id === question?.id ? 'secondary' : 'ghost'} disabled={uploading}
                            className="w-full justify-start text-start" aria-pressed={item.id === question?.id} onClick={() => setSelectedId(item.id)}>
                            <bdi>{index + 1}.{i + 1}</bdi>
                            <span className="min-w-0 flex-1 truncate">{item.text || label('Untitled question', 'سؤال بدون عنوان')}</span>
                            <span>{item.points}</span>
                            {!invalidQuestion(item) && <Check className="size-3 text-primary" aria-label={label('Complete', 'مكتمل')} />}
                          </Button>
                        ))}
                      </div>
                    </section>
                  ))}
                  {removed && <Button variant="outline" onClick={() => {
                    const questions = [...draft.questions];
                    questions.splice(removed.index, 0, removed.question);
                    change({ questions }); setSelectedId(removed.question.id); setRemoved(undefined);
                  }}><Undo2 className="size-4" aria-hidden />{label('Undo removal', 'تراجع عن الحذف')}</Button>}
                </div>
                {question ? <div className="min-w-0 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="icon" variant="outline" disabled={uploading} title={label('Move up', 'تحريك لأعلى')} aria-label={label('Move up', 'تحريك لأعلى')} onClick={() => moveQuestion(-1)}><ArrowUp className="size-4" aria-hidden /></Button>
                    <Button size="icon" variant="outline" disabled={uploading} title={label('Move down', 'تحريك لأسفل')} aria-label={label('Move down', 'تحريك لأسفل')} onClick={() => moveQuestion(1)}><ArrowDown className="size-4" aria-hidden /></Button>
                    <Button size="icon" variant="outline" disabled={uploading || draft.questions.length >= 500} title={label('Duplicate', 'نسخ سؤال')} aria-label={label('Duplicate', 'نسخ سؤال')} onClick={() => append([{ ...question, id: crypto.randomUUID(), bankQuestionId: undefined, text: `${question.text} ${label('(copy)', '(نسخة)')}`.trim() }])}><Copy className="size-4" aria-hidden /></Button>
                    <Button size="sm" variant="ghost" disabled={uploading} onClick={() => {
                      setRemoved({ index: questionIndex, question });
                      change({ questions: draft.questions.filter((item) => item.id !== question.id) });
                    }}><Trash2 className="size-4" aria-hidden />{label('Remove', 'حذف')}</Button>
                  </div>
                  <QuestionEditor key={question.id} question={question} courseId={draft.courseId} isAr={isAr}
                    onUploading={setUploading} onChange={(next) => change({ questions: draft.questions.map((item) => item.id === next.id ? next : item) })} />
                </div> : <p className="text-sm text-muted-foreground">{label('Add a question to start editing.', 'أضف سؤالًا لبدء التعديل.')}</p>}
              </div>}
            </>)}
            {step === 2 && <div className="space-y-5">
              {!locked && <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="space-y-1.5 text-sm font-medium"><span>{label('Duration (minutes)', 'المدة بالدقائق')}</span><Input type="number" min={1} max={180} value={draft.durationMinutes || ''} onChange={(event) => change({ durationMinutes: Number(event.target.value) })} /></label>
                  <div className="space-y-1.5 text-sm font-medium"><label htmlFor="builder-start">{label('Start (Cairo time)', 'الفتح بتوقيت القاهرة')}</label><DateTimePicker id="builder-start" locale={locale} timeZone="Africa/Cairo" value={draft.startsAt} onChange={(value) => change({ startsAt: value })} /></div>
                  <div className="space-y-1.5 text-sm font-medium"><label htmlFor="builder-close">{label('Close (Cairo time)', 'القفل بتوقيت القاهرة')}</label><DateTimePicker id="builder-close" locale={locale} timeZone="Africa/Cairo" value={draft.endsAt} onChange={(value) => change({ endsAt: value })} /></div>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={draft.allowResume} onCheckedChange={(checked) => change({ allowResume: checked === true })} />
                  {label('Allow students to resume', 'السماح للطلاب بالاستئناف')}
                </label>
                <fieldset className="space-y-3 rounded-xl border border-border p-4">
                  <legend className="px-1 text-sm font-semibold">{label('Question delivery', 'توزيع الأسئلة')}</legend>
                  <div className="flex flex-wrap gap-2">
                    <Button aria-pressed={!draft.randomizeQuestions} variant={!draft.randomizeQuestions ? 'default' : 'outline'} onClick={() => change({ randomizeQuestions: false })}>{label('Fixed', 'ثابت')}</Button>
                    <Button aria-pressed={draft.randomizeQuestions} variant={draft.randomizeQuestions ? 'default' : 'outline'} onClick={() => change({ randomizeQuestions: true })}>{label('Random per student', 'عشوائي لكل طالب')}</Button>
                  </div>
                  {draft.randomizeQuestions && <div className="grid gap-4 sm:grid-cols-2">
                    {TYPES.map((type) => <div key={type} className="space-y-2">
                      <p className="text-sm font-semibold">{type === 'mcq' ? label('Multiple choice', 'اختيار من متعدد') : label('True or false', 'صح أم خطأ')}</p>
                      {MARKS.map((points) => {
                        const count = quotaCount(type, points);
                        const available = pool(type, points).length;
                        return <label key={points} className="flex items-center justify-between gap-2 text-sm">
                          <span>{points} {label('marks', 'درجة')} <small className={count && available < count * 3 ? 'text-amber-500' : 'text-muted-foreground'}>· {available} {label('available', 'متاح')}{count > 0 && available >= count && available < count * 3 ? ` · ${label('limited variety', 'تنوع محدود')}` : ''}</small></span>
                          <Input type="number" min={0} max={50} className="w-20" value={count} onChange={(event) => change({
                            deliveryQuotas: [...draft.deliveryQuotas.filter((quota) => quota.type !== type || quota.points !== points),
                              { type, points, count: Math.max(0, Math.min(50, Math.trunc(Number(event.target.value)))) }],
                          })} />
                        </label>;
                      })}
                    </div>)}
                  </div>}
                </fieldset>
              </>}
              <QuizReleaseControls resultsReleaseMode={draft.resultsReleaseMode} reviewReleaseMode={draft.reviewReleaseMode}
                publishResults={draft.publishResults} allowReview={draft.allowReview} endsAt={endsAt ?? undefined}
                onResultsMode={(resultsReleaseMode) => change({ resultsReleaseMode })}
                onReviewMode={(reviewReleaseMode) => change({ reviewReleaseMode })}
                onAllowReview={(allowReview) => change({ allowReview })}
                onPublishResults={(publishResults) => change({ publishResults })} />
            </div>}
            {step === 3 && <div className="space-y-4">
              <div><h2 className="text-xl font-semibold">{draft.title || label('Untitled quiz', 'اختبار بدون عنوان')}</h2>
                <p className="text-sm text-muted-foreground">{course?.code ?? quiz?.courseCode} · {draft.durationMinutes} {label('minutes', 'دقيقة')}</p>
                {draft.description && <p className="mt-2 text-sm">{draft.description}</p>}
              </div>
              {!locked && warnings.length > 0 && <ul className="space-y-1 rounded-xl border border-amber-500/30 p-3 text-sm">
                {warnings.map((warning) => <li key={warning.message}><Button className="h-auto whitespace-normal p-1 text-start" variant="link" onClick={() => setStep(warning.step)}>{warning.message}</Button></li>)}
              </ul>}
              {draft.randomizeQuestions && <p className="text-sm text-muted-foreground">{label('Sample paper with the selected quotas.', 'نموذج معاينة حسب التوزيع المحدد.')}</p>}
              <QuizSections questions={delivered} version={2} isAr={isAr} renderQuestion={(item, _index, number) => <div key={item.id} className="space-y-2 rounded-lg border border-border p-3 text-sm">
                <p className="font-semibold"><bdi>{number}</bdi> {item.text} <span className="text-xs text-muted-foreground">· {item.points} {label('marks', 'درجة')}</span></p>
                {item.imageId && <ProtectedQuestionImage path={bankImagePath(draft.courseId, item.imageId)} isAr={isAr} />}
                <ul className="grid gap-2 sm:grid-cols-2">{item.options.map((option, index) => <li key={index} className="rounded border border-border p-2">{option || '—'}</li>)}</ul>
              </div>} />
            </div>}
          </section>
          <aside className="space-y-3 rounded-2xl border border-border bg-card p-4 lg:sticky lg:top-20">
            <h2 className="text-sm font-semibold">{label('Delivery summary', 'ملخص الاختبار')}</h2>
            <dl className="grid grid-cols-[1fr_auto] gap-2 text-sm">
              <dt>{label('Course', 'المقرر')}</dt><dd>{course?.code ?? quiz?.courseCode ?? '—'}</dd>
              <dt>{label('Multiple choice', 'اختيار من متعدد')}</dt><dd>{counts[0]}</dd>
              <dt>{label('True or false', 'صح أم خطأ')}</dt><dd>{counts[1]}</dd>
              <dt>{label('Total questions', 'إجمالي الأسئلة')}</dt><dd>{totalCount}</dd>
              <dt>{label('Total marks', 'إجمالي الدرجات')}</dt><dd className="font-semibold tabular-nums">{marks}</dd>
              <dt>{label('Delivery', 'التوزيع')}</dt><dd>{draft.randomizeQuestions ? label('Random', 'عشوائي') : label('Fixed', 'ثابت')}</dd>
            </dl>
          </aside>
        </div>
      </fieldset>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <Button variant="outline" disabled={uploading || recovery !== undefined || status === 'saving'} onClick={() => void save(false)}>
          <Save className="size-4" aria-hidden />{locked ? label('Save release settings', 'حفظ إعدادات الإعلان') : label('Save draft', 'حفظ المسودة')}
        </Button>
        {step < 3 ? <Button disabled={uploading || status === 'saving'} onClick={() => setStep(step + 1)}>{label('Next step', 'الخطوة التالية')}</Button> : !locked && <>
          <Button disabled={warnings.length > 0 || Boolean(recovery) || status === 'saving'} onClick={() => setPublishOpen(true)}>
            <Send className="size-4" aria-hidden />{label('Publish quiz', 'نشر الاختبار')}
          </Button>
        </>}
      </footer>
      <ConfirmDialog dir={isAr ? 'rtl' : 'ltr'} open={publishOpen} onOpenChange={setPublishOpen}
        title={label('Publish this quiz?', 'نشر الاختبار؟')}
        description={label('Publishing locks the questions, delivery and timing.', 'النشر بيثبّت الأسئلة وطريقة التوزيع والمواعيد.')}
        confirmLabel={label('Publish', 'نشر')} cancelLabel={label('Cancel', 'إلغاء')} destructive={false} onConfirm={() => void save(true)} />
      <ConfirmDialog dir={isAr ? 'rtl' : 'ltr'} open={leave} onOpenChange={setLeave}
        title={label('Leave the editor?', 'مغادرة المحرر؟')}
        description={label('Your latest changes have not been saved to the server.', 'آخر تغييراتك لسه ما اتحفظتش على الخادم.')}
        confirmLabel={label('Leave', 'مغادرة')} cancelLabel={label('Keep editing', 'متابعة التعديل')} onConfirm={() => router.push(returnPath)} />
      <ConfirmDialog dir={isAr ? 'rtl' : 'ltr'} open={Boolean(courseChange)} onOpenChange={(open) => { if (!open) setCourseChange(''); }}
        title={label('Change course and clear questions?', 'تغيير المقرر ومسح الأسئلة؟')}
        description={label('The current question selection belongs to the previous course.', 'الأسئلة الحالية مرتبطة بالمقرر السابق.')}
        confirmLabel={label('Change course', 'تغيير المقرر')} cancelLabel={label('Cancel', 'إلغاء')}
        onConfirm={() => { change({ courseId: courseChange, questions: [] }); setRemoved(undefined); setSelectedId(''); }} />
    </main>
  );
}
