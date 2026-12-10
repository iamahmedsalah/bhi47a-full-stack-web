'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale } from 'next-intl';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown, ArrowUp, Check, ChevronDown, ChevronUp, ClipboardList,
  Copy, Database, Eye, FileSpreadsheet, FolderOpen, ListChecks, ListPlus, Plus,
  RotateCcw, Save, Send, SlidersHorizontal, Trash2, TriangleAlert, Undo2, X,
} from 'lucide-react';
import { isQuizQuestionMark, PERMISSIONS, QUIZ_MARKS_ERROR, type QuizReleaseMode } from '@student-portal/shared';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DateTimePicker } from '@/components/ui/date-time-picker';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useHydrated } from '@/hooks/use-hydrated';
import { getApiErrorDetails, getApiErrorMessage } from '@/lib/api';
import { cairoDateTimeToIso, toCairoDateTimeLocal } from '@/lib/cairo-time';
import { useAuth } from '@/providers/auth-provider';
import {
  getQuiz, getQuizCourseOptions, saveBuilderDraft,
  type QuizDeliveryQuota, type QuizDraftPayload, type QuizItem, type QuizQuestion,
} from '../../api';
import { AuthorQuizQuestionCard } from '../quiz-question-card';
import { QuizReleaseControls } from '../quiz-release-controls';
import { QuizResumeSetting } from '../quiz-resume-setting';
import { QuizRetryState } from '../quiz-retry-state';
import { QuizSections } from '../quiz-sections';
import { emptyQuestion, invalidQuestion, QuestionEditor, questionIssue, QUIZ_MARKS_ERROR_AR } from './question-editor';
import { ExcelImportPreview, QuestionBankPicker } from './question-sources';

const TYPES = ['mcq', 'true_false'] as const;
const RELEASE_FIELDS = ['resultsReleaseMode', 'reviewReleaseMode', 'publishResults', 'allowReview'] as const;

type BuilderDraft = {
  courseId: string; title: string; description: string; questions: QuizQuestion[];
  startsAt: string; endsAt: string; durationMinutes: number; allowResume: boolean;
  randomizeQuestions: boolean; deliveryQuotas: QuizDeliveryQuota[];
  resultsReleaseMode: QuizReleaseMode; reviewReleaseMode: QuizReleaseMode;
  publishResults: boolean; allowReview: boolean;
};

type Recovery = { draft: BuilderDraft; key: string; revision?: number; quizId?: string; sourceStorageKey?: string };
type BuilderIssue = { step: number; target: string; message: string; questionId?: string };
type ReleaseField = typeof RELEASE_FIELDS[number];
type ReleaseSettings = Pick<BuilderDraft, ReleaseField>;
type ReleaseConflict = { latest: QuizItem; fields: ReleaseField[]; changes: Partial<ReleaseSettings> };

function releaseSettings(draft: BuilderDraft): ReleaseSettings {
  const { resultsReleaseMode, reviewReleaseMode, publishResults, allowReview } = draft;
  return { resultsReleaseMode, reviewReleaseMode, publishResults, allowReview };
}

function questionKey(question: QuizQuestion) {
  const normalize = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  const choices = question.options.map((text, index) => JSON.stringify([
    normalize(text), question.optionImages?.find(({ optionIndex }) => optionIndex === index)?.imageId ?? '',
  ]));
  return JSON.stringify([question.type, normalize(question.text), question.imageId ?? '',
    choices[question.correctOptionIndex], question.type === 'mcq' ? [...choices].sort() : choices]);
}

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
    return saved.draft && typeof saved.key === 'string' && Array.isArray(saved.draft.questions)
      ? { ...saved, sourceStorageKey: key }
      : undefined;
  } catch {
    return undefined;
  }
}

function readLegacyDraft(userId: string, initialCourseId: string): Recovery | undefined {
  try {
    const sourceStorageKey = `portal_quiz_creator_draft_${userId}`;
    const value = localStorage.getItem(sourceStorageKey);
    if (!value) return undefined;
    const legacy = JSON.parse(value) as Partial<QuizItem>;
    if (!Array.isArray(legacy.questions)) return undefined;
    return {
      key: crypto.randomUUID(),
      sourceStorageKey,
      draft: {
        ...makeDraft(initialCourseId, { ...legacy, startsAt: undefined, endsAt: undefined } as QuizItem),
        courseId: legacy.courseId || initialCourseId,
        startsAt: legacy.startsAt ?? '', endsAt: legacy.endsAt ?? '',
        questions: legacy.questions,
      },
    };
  } catch { return undefined; }
}

type BuilderWorkspace = {
  onOpenDraft: (id: string) => void;
  onPublish: () => void;
  onBack: () => void;
  onDirtyChange: (dirty: boolean) => void;
};

export function QuizBuilder({ quizId, initialCourseId = '', workspace }: {
  quizId?: string;
  initialCourseId?: string;
  workspace?: BuilderWorkspace;
}) {
  const { user } = useAuth();
  const locale = useLocale();
  const isAr = locale === 'ar';
  const hydrated = useHydrated();
  const [retry, setRetry] = useState<{ key: string; message: string }>();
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
  const quizLoadFailed = Boolean(quizId && !quiz.data && quiz.isError);
  const coursesLoadFailed = !courses.data && courses.isError;
  const loadError = quizLoadFailed ? quiz.error : coursesLoadFailed ? courses.error : null;
  const loadKey = `${user?._id ?? ''}:${quizId ?? ''}`;
  const retrying = retry?.key === loadKey ? retry : undefined;
  if (loadError || retrying) {
    const message = retrying?.message ?? getApiErrorMessage(loadError);
    const retryLoad = async () => {
      setRetry({ key: loadKey, message });
      try {
        await Promise.all([
          quizLoadFailed && quiz.refetch(),
          coursesLoadFailed && courses.refetch(),
        ]);
      } finally {
        setRetry((current) => current?.key === loadKey ? undefined : current);
      }
    };
    return <QuizRetryState isAr={isAr} message={message} retrying={Boolean(retrying)} onRetry={() => void retryLoad()} />;
  }
  if ((quizId && !quiz.data) || !courses.data || !user) {
    return <p role="status">{isAr ? 'جاري تحميل المحرر…' : 'Loading builder…'}</p>;
  }
  return <BuilderForm key={quizId ?? 'new'} quiz={quiz.data} initialCourseId={initialCourseId} courses={courses.data} userId={user._id} isAdmin={user.role === 'admin'} workspace={workspace} />;
}

function BuilderForm({ quiz, userId, isAdmin, initialCourseId, courses, workspace }: {
  quiz?: QuizItem; userId: string; isAdmin: boolean; initialCourseId: string;
  courses: Awaited<ReturnType<typeof getQuizCourseOptions>>;
  workspace?: BuilderWorkspace;
}) {
  const locale = useLocale();
  const isAr = locale === 'ar';
  const label = (en: string, ar: string) => isAr ? ar : en;
  const router = useRouter();
  const client = useQueryClient();
  const returnPath = `/${locale}/admin/quizzes`;
  const Heading = workspace ? 'h2' : 'h1';
  const openDraft = workspace?.onOpenDraft ?? ((id: string) => router.replace(`${returnPath}/${id}/edit`));
  const goBack = workspace?.onBack ?? (() => router.push(returnPath));
  const onDirtyChange = workspace?.onDirtyChange;
  const locked = Boolean(quiz?.publishedAt);
  const [draft, setDraft] = useState(() => makeDraft(initialCourseId, quiz));
  const storageKey = `quiz-builder-v2:${userId}:${quiz?._id ?? 'new'}`;
  const [recovery, setRecovery] = useState(() => locked ? undefined :
    readRecovery(storageKey) ?? (!quiz ? readLegacyDraft(userId, initialCourseId) : undefined));
  const recoveryQuizId = recovery?.quizId;
  const [draftKey, setDraftKey] = useState(() => quiz?.draftKey ?? recovery?.key ?? crypto.randomUUID());
  const [server, setServer] = useState(quiz);
  const [dirty, setDirty] = useState(false);
  const [step, setStep] = useState(locked ? 3 : 0);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const summaryId = useId();
  const [source, setSource] = useState<'manual' | 'excel' | 'bank'>('manual');
  const [selectedId, setSelectedId] = useState('');
  const [removed, setRemoved] = useState<{ question: QuizQuestion; index: number }>();
  const [uploading, setUploading] = useState(false);
  const [status, setStatus] = useState<'unsaved' | 'saving' | 'saved' | 'error'>(quiz ? 'saved' : 'unsaved');
  const [error, setError] = useState('');
  const [releaseConflict, setReleaseConflict] = useState<ReleaseConflict>();
  const [useLatest, setUseLatest] = useState<Partial<Record<ReleaseField, boolean>>>({});
  const [publishOpen, setPublishOpen] = useState(false);
  const [questionPreview, setQuestionPreview] = useState(false);
  const [focusTarget, setFocusTarget] = useState<{ id: string }>();
  const [leave, setLeave] = useState(false);
  const [courseChange, setCourseChange] = useState('');
  const inFlight = useRef(false);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!focusTarget) return;
    const target = document.getElementById(focusTarget.id);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'center' });
  }, [focusTarget]);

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
  const marksForType = (type: QuizQuestion['type']) => [...new Set([
    ...draft.questions.filter((item) => item.type === type && isQuizQuestionMark(item.points)).map((item) => item.points),
    ...draft.deliveryQuotas.filter((quota) => quota.type === type && quota.count > 0).map((quota) => quota.points),
  ])].sort((a, b) => b - a);
  const delivered = draft.randomizeQuestions
    ? TYPES.flatMap((type) => marksForType(type).flatMap((points) => pool(type, points).slice(0, quotaCount(type, points))))
    : draft.questions;
  const counts = TYPES.map((type) => draft.randomizeQuestions
    ? draft.deliveryQuotas.reduce((sum, quota) => quota.type === type ? sum + quota.count : sum, 0)
    : draft.questions.filter((item) => item.type === type).length);
  const totalCount = counts[0] + counts[1];
  const marks = draft.randomizeQuestions
    ? draft.deliveryQuotas.reduce((sum, quota) => sum + quota.count * quota.points, 0)
    : draft.questions.reduce((sum, item) => sum + item.points, 0);
  const issueMessages = {
    'question-text': label('Enter the question text.', 'اكتب نص السؤال.'),
    'question-options': label('Enter distinct answers for each option.', 'اكتب إجابات مختلفة للاختيارات.'),
    'question-correct': label('Select the correct answer.', 'حدد الإجابة الصحيحة.'),
    'question-points': label(QUIZ_MARKS_ERROR, QUIZ_MARKS_ERROR_AR),
  };
  const questionCounts = { mcq: 0, true_false: 0 };
  const warnings: BuilderIssue[] = [
    ...(!draft.courseId ? [{ step: 0, target: 'builder-course', message: label('Choose a course.', 'اختر المقرر.') }] : []),
    ...(!draft.title.trim() ? [{ step: 0, target: 'builder-title', message: label('Enter the quiz title.', 'اكتب عنوان الاختبار.') }] : []),
    ...draft.questions.flatMap((item) => {
      const number = `${item.type === 'mcq' ? '1' : '2'}.${++questionCounts[item.type]}`;
      const issue = questionIssue(item);
      return issue ? [{ step: 1, questionId: item.id, target: `${issue.field}-${item.id}${issue.field === 'question-options' ? `-${issue.index}` : ''}`,
        message: `${label('Question', 'السؤال')} ${number} · ${issueMessages[issue.field]}` }] : [];
    }),
    ...(!counts[0] || !counts[1] || totalCount > 50 ? [{ step: 2, target: 'builder-delivery', message: label('Deliver 2–50 questions with both question types.', 'حدّد من سؤالين إلى ٥٠ سؤالًا من النوعين.') }] : []),
    ...(draft.randomizeQuestions ? draft.deliveryQuotas.filter((quota) => quota.count > pool(quota.type, quota.points).length).map((quota) => ({
      step: 2, target: `builder-quota-${quota.type}-${quota.points}`,
      message: `${quota.type === 'mcq' ? label('Multiple choice', 'اختيار من متعدد') : label('True or false', 'صح أم خطأ')} · ${quota.points} · ${label('Not enough questions for this quota.', 'عدد الأسئلة المتاحة أقل من المطلوب.')}`,
    })) : []),
    ...((draft.resultsReleaseMode === 'after_close' || draft.reviewReleaseMode === 'after_close') && !endsAt
      ? [{ step: 2, target: 'builder-close', message: label('Set a closing time for automatic release.', 'حدّد وقت الإغلاق للنشر التلقائي.') }] : []),
    ...(!draft.durationMinutes || draft.durationMinutes > 180 || (startsAt && endsAt && Date.parse(endsAt) - Date.parse(startsAt) < draft.durationMinutes * 60000)
      ? [{ step: 2, target: 'builder-duration', message: label('The availability window must fit the quiz duration.', 'نافذة الإتاحة لازم تكفي مدة الاختبار.') }] : []),
  ];

  function goToIssue(issue: BuilderIssue) {
    setStep(issue.step);
    if (issue.questionId) {
      setSource('manual');
      setSelectedId(issue.questionId);
    }
    setFocusTarget({ id: issue.target });
  }

  function append(questions: QuizQuestion[], replace = false) {
    const base = replace ? [] : draft.questions;
    const knownIds = new Set(base.flatMap((item) => [item.id, ...(item.bankQuestionId ? [item.bankQuestionId] : [])]));
    const compareContent = source !== 'manual';
    const knownContent = new Set(compareContent ? base.map(questionKey) : []);
    const newQuestions = questions.filter((item) => {
      const identity = item.bankQuestionId ?? item.id;
      if (knownIds.has(identity)) return false;
      if (compareContent) {
        const key = questionKey(item);
        if (knownContent.has(key)) return false;
        knownContent.add(key);
      }
      knownIds.add(identity);
      return true;
    });
    if (base.length + newQuestions.length > 500) {
      setError(label('A quiz can contain up to 500 questions. Reduce the selection and try again.', 'الحد الأقصى للكويز ٥٠٠ سؤال. قلّل التحديد وحاول تاني.'));
      return;
    }
    change({ questions: [...base, ...newQuestions] });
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
    if (inFlight.current || uploading || releaseConflict) return;
    if (!draft.courseId) {
      setError(label('Choose a course before saving.', 'اختر المقرر قبل الحفظ.'));
      setStep(0);
      return;
    }
    const invalidMarks = !locked && draft.questions.find((item) => !isQuizQuestionMark(item.points));
    if (invalidMarks) {
      setError(issueMessages['question-points']);
      goToIssue({ step: 1, target: `question-points-${invalidMarks.id}`, message: issueMessages['question-points'], questionId: invalidMarks.id });
      return;
    }
    if (publish && warnings.length) {
      setError(warnings[0].message);
      goToIssue(warnings[0]);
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
    const release = releaseSettings(draft);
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
      } else if (locked) {
        const baseline = releaseSettings(makeDraft(initialCourseId, saved));
        const changed = RELEASE_FIELDS.filter((field) => release[field] !== baseline[field]);
        if (changed.length) {
          const pickChanges = (fields: readonly ReleaseField[]) => Object.fromEntries(fields.map((field) => [field, release[field]])) as Partial<ReleaseSettings>;
          const id = saved._id;
          try {
            saved = await saveBuilderDraft({ ...pickChanges(changed), revision: saved.revision }, id);
          } catch (cause) {
            if (getApiErrorDetails(cause).code !== 'QUIZ_REVISION_CONFLICT') throw cause;
            const latest = await getQuiz(id);
            const current = releaseSettings(makeDraft(initialCourseId, latest));
            const pending = changed.filter((field) => current[field] !== release[field]);
            const overlaps = pending.filter((field) => current[field] !== baseline[field]);
            if (overlaps.length) {
              setUseLatest({});
              setReleaseConflict({ latest, fields: overlaps, changes: pickChanges(pending) });
              setStatus('error');
              return;
            }
            saved = pending.length ? await saveBuilderDraft({ ...pickChanges(pending), revision: latest.revision }, id) : latest;
          }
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
      if (publish) {
        if (workspace) workspace.onPublish();
        else router.push(returnPath);
      } else if (!quiz) openDraft(saved._id);
    } catch (cause) {
      const detail = getApiErrorDetails(cause);
      setError(detail.code === 'QUIZ_AVAILABILITY_LOCKED'
        ? label('Availability is locked while students can take the quiz.', 'إتاحة الاختبار مقفولة طول فترة دخول الطلاب.')
        : detail.code === 'QUIZ_REVISION_CONFLICT'
          ? label('The quiz changed elsewhere. Your edits are still here. Try saving again.', 'الكويز اتعدّل من مكان تاني. تغييراتك لسه موجودة. جرّب الحفظ تاني.')
          : detail.message);
      setStatus('error');
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <section dir={isAr ? 'rtl' : 'ltr'} className={`mx-auto max-w-7xl space-y-5 ${summaryOpen
      ? 'pb-[calc(5rem_+_min(18rem,45dvh)_+_env(safe-area-inset-bottom))]'
      : 'pb-[calc(5rem_+_env(safe-area-inset-bottom))]'}`}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Button variant="outline" className="mb-2" disabled={status === 'saving' || uploading} onClick={() => dirty && !workspace ? setLeave(true) : goBack()}><ListChecks aria-hidden="true" />{label('Back to quiz list', 'الرجوع لجدول الكويزات')}</Button>
          <Heading className="text-2xl font-semibold tracking-tight">{label('Quiz Builder', 'تحرير كويز')}</Heading>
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
        }}><RotateCcw className="size-4" aria-hidden="true" />{label('Recover draft', 'استرجاع المسودة')}</Button>}
        {recoveryQuizId && !quiz && <Button size="sm" variant="outline" onClick={() => {
          try { localStorage.setItem(`quiz-builder-v2:${userId}:${recoveryQuizId}`, JSON.stringify(recovery)); } catch { /* Open the server copy. */ }
          openDraft(recoveryQuizId);
        }}><FolderOpen className="size-4" aria-hidden="true" />{label('Open saved draft', 'فتح المسودة المحفوظة')}</Button>}
        <Button size="sm" variant="destructive" onClick={() => {
          try {
            localStorage.removeItem(recovery.sourceStorageKey ?? storageKey);
            setRecovery(undefined);
          } catch {
            setError(label('Could not discard the local copy. Try again.', 'تعذّر تجاهل النسخة المحلية. جرّب تاني.'));
          }
        }}><X className="size-4" aria-hidden="true" />{label('Discard local copy', 'تجاهل النسخة المحلية')}</Button>
      </div>}
      <nav aria-label={label('Builder steps', 'خطوات إعداد الاختبار')} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {steps.map(({ title, icon: Icon }, index) => (
          <Button key={title} variant={step === index ? 'default' : 'outline'} aria-current={step === index ? 'step' : undefined}
            className="h-auto min-h-11 justify-start whitespace-normal text-start" disabled={(locked && index < 2) || uploading || status === 'saving'}
            onClick={() => setStep(index)}><Icon className="size-4 shrink-0" aria-hidden />{title}</Button>
        ))}
      </nav>
      {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {releaseConflict && <section className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4" aria-labelledby="release-conflict-title">
        <h3 id="release-conflict-title" className="font-semibold">{label('Release settings changed in another session', 'إعدادات الإعلان اتغيّرت من جلسة تانية')}</h3>
        {releaseConflict.fields.map((field) => {
          const titles = {
            resultsReleaseMode: label('Grade release mode', 'طريقة إعلان الدرجات'), reviewReleaseMode: label('Answer review mode', 'طريقة إتاحة مراجعة الإجابات'),
            publishResults: label('Release grades', 'إعلان الدرجات'), allowReview: label('Allow answer review', 'إتاحة مراجعة الإجابات'),
          };
          const current = makeDraft(initialCourseId, releaseConflict.latest)[field];
          const format = (value: string | boolean | undefined) => {
            if (typeof value === 'boolean') return value ? label('Enabled', 'مفعّل') : label('Disabled', 'متوقف');
            return value === 'after_close' ? label('After closing', 'بعد الإغلاق') : value === 'manual' ? label('Manual', 'يدوي') : value;
          };
          return <label key={field} className="grid max-w-md gap-1 text-sm">{titles[field]}
            <select className="rounded-lg border border-border bg-background p-2" value={useLatest[field] ? 'latest' : 'mine'} onChange={(event) => setUseLatest((previous) => ({ ...previous, [field]: event.target.value === 'latest' }))}>
              <option value="mine">{label('My edit', 'تعديلي')} · {format(releaseConflict.changes[field])}</option>
              <option value="latest">{label('Current server setting', 'الإعداد الموجود على الخادم')} · {format(current)}</option>
            </select>
          </label>;
        })}
        <Button variant="outline" onClick={() => {
          const baseline = makeDraft(initialCourseId, releaseConflict.latest);
          const changes = Object.fromEntries(Object.entries(releaseConflict.changes).filter(([field]) => !useLatest[field as ReleaseField]));
          setServer(releaseConflict.latest);
          setDraft({ ...baseline, ...changes });
          setReleaseConflict(undefined);
          setDirty(Object.keys(changes).length > 0);
        }}>{label('Apply choices', 'تطبيق الاختيارات')}</Button>
      </section>}
      <fieldset disabled={status === 'saving' || Boolean(releaseConflict)} className="min-w-0 [&_[aria-invalid=true]]:border-destructive">
        <div className="grid">
          <section className="min-w-0 space-y-5 rounded-2xl border border-border bg-card p-4 sm:p-6">
            {step === 0 && <div className="space-y-4">
              <label className="block space-y-1.5 text-sm font-medium">
                <span id="quiz-builder-course">{label('Course', 'المقرر')}</span>
                <Select value={draft.courseId} disabled={Boolean(server)} onValueChange={(courseId) => {
                  if (draft.questions.length) setCourseChange(courseId);
                  else change({ courseId });
                }}>
                  <SelectTrigger id="builder-course" aria-invalid={Boolean(focusTarget) && !draft.courseId} aria-labelledby="quiz-builder-course"><SelectValue placeholder={label('Choose a course', 'اختر مقررًا')} /></SelectTrigger>
                  <SelectContent dir={isAr ? 'rtl' : 'ltr'}>{courses.map((item) => <SelectItem key={item._id} value={item._id}>{item.code} · {isAr ? item.nameAr || item.name : item.name}</SelectItem>)}</SelectContent>
                </Select>
              </label>
              <label className="block space-y-1.5 text-sm font-medium"><span>{label('Quiz title', 'عنوان الاختبار')}</span><Input id="builder-title" aria-invalid={Boolean(focusTarget) && !draft.title.trim()} value={draft.title} maxLength={250} onChange={(event) => change({ title: event.target.value })} /></label>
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
              {source === 'excel' && <ExcelImportPreview courseId={draft.courseId} isAr={isAr} onApply={append} onUploading={setUploading} />}
              {source === 'bank' && <QuestionBankPicker key={draft.courseId} courseId={draft.courseId} isAdmin={isAdmin} isAr={isAr} onAdd={append} onUploading={setUploading}
                capacity={500 - draft.questions.length} excludeIds={draft.questions.flatMap(({ bankQuestionId }) => bankQuestionId ? [bankQuestionId] : [])} />}
              {source === 'manual' && <div className="grid gap-4 xl:grid-cols-[minmax(11rem,0.65fr)_minmax(0,1fr)]">
                <div className="space-y-3 rounded-xl border border-border p-3">
                  {TYPES.map((type, index) => (
                    <section key={type} className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-sm font-semibold">{type === 'mcq' ? label('Multiple choice', 'اختيار من متعدد') : label('True or false', 'صح أم خطأ')}</h2>
                        <Button type="button" size="icon" variant="outline"
                          className="size-11 shrink-0 border-primary/40 bg-primary/10 text-primary hover:border-primary/60 hover:bg-primary/20 hover:text-primary [&_svg]:size-5"
                          title={type === 'mcq' ? label('Add multiple-choice question', 'إضافة سؤال اختيار من متعدد') : label('Add true or false question', 'إضافة سؤال صح أو خطأ')}
                          aria-label={type === 'mcq' ? label('Add MCQ', 'إضافة اختيار من متعدد') : label('Add true or false', 'إضافة صح أو خطأ')}
                          disabled={uploading || draft.questions.length >= 500}
                          onClick={() => append([emptyQuestion(type, crypto.randomUUID(), isAr)])}>
                          {type === 'mcq' ? <ListPlus className="size-5" aria-hidden="true" /> : (
                            <span className="relative me-0.5" aria-hidden="true">
                              <ListChecks className="size-5" />
                              <Plus className="absolute -end-1 -bottom-0.5 size-3! rounded-sm bg-card" />
                            </span>
                          )}
                        </Button>
                      </div>
                      <div className="max-h-64 space-y-1 overflow-y-auto">
                        {draft.questions.filter((item) => item.type === type).map((item, i) => (
                          <Button key={item.id} variant={item.id === question?.id ? 'secondary' : 'ghost'} disabled={uploading}
                            className="w-full justify-start text-start" aria-pressed={item.id === question?.id} onClick={() => setSelectedId(item.id)}>
                            <bdi>{index + 1}.{i + 1}</bdi>
                            <span className="min-w-0 flex-1 truncate">{item.text || label('Untitled question', 'سؤال بدون عنوان')}</span>
                            <span>{item.points}</span>
                            {invalidQuestion(item)
                              ? <TriangleAlert className="size-4 text-destructive" aria-label={label('Incomplete', 'غير مكتمل')} />
                              : <Check className="size-4 text-emerald-600 dark:text-emerald-400" aria-label={label('Complete', 'مكتمل')} />}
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
                    <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => setQuestionPreview(true)}>
                      <Eye className="size-4" aria-hidden="true" />{label('Preview question', 'معاينة السؤال')}
                    </Button>
                    <Button size="icon" variant="outline" disabled={uploading} title={label('Move up', 'تحريك لأعلى')} aria-label={label('Move up', 'تحريك لأعلى')} onClick={() => moveQuestion(-1)}><ArrowUp className="size-4" aria-hidden /></Button>
                    <Button size="icon" variant="outline" disabled={uploading} title={label('Move down', 'تحريك لأسفل')} aria-label={label('Move down', 'تحريك لأسفل')} onClick={() => moveQuestion(1)}><ArrowDown className="size-4" aria-hidden /></Button>
                    <Button size="icon" variant="outline" disabled={uploading || draft.questions.length >= 500} title={label('Duplicate', 'نسخ سؤال')} aria-label={label('Duplicate', 'نسخ سؤال')} onClick={() => append([{ ...question, id: crypto.randomUUID(), bankQuestionId: undefined, text: `${question.text} ${label('(copy)', '(نسخة)')}`.trim() }])}><Copy className="size-4" aria-hidden /></Button>
                    <Button size="sm" variant="ghost" disabled={uploading} onClick={() => {
                      setRemoved({ index: questionIndex, question });
                      change({ questions: draft.questions.filter((item) => item.id !== question.id) });
                    }}><Trash2 className="size-4" aria-hidden />{label('Remove from quiz', 'إزالة من الكويز')}</Button>
                  </div>
                  <QuestionEditor key={question.id} question={question} courseId={draft.courseId} isAr={isAr} showErrors={Boolean(focusTarget)}
                    onUploading={setUploading} onChange={(next) => change({ questions: draft.questions.map((item) => item.id === next.id ? next : item) })} />
                </div> : <p className="text-sm text-muted-foreground">{label('Add a question to start editing.', 'أضف سؤالًا لبدء التعديل.')}</p>}
              </div>}
            </>)}
            {step === 2 && <div className="space-y-5">
              {!locked && <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="space-y-1.5 text-sm font-medium"><span>{label('Duration (minutes)', 'المدة بالدقائق')}</span><Input id="builder-duration" aria-invalid={Boolean(focusTarget) && warnings.some((issue) => issue.target === 'builder-duration')} type="number" min={1} max={180} value={draft.durationMinutes || ''} onChange={(event) => change({ durationMinutes: Number(event.target.value) })} /></label>
                  <div className="space-y-1.5 text-sm font-medium"><label htmlFor="builder-start">{label('Start (Cairo time)', 'الفتح بتوقيت القاهرة')}</label><DateTimePicker id="builder-start" locale={locale} timeZone="Africa/Cairo" value={draft.startsAt} onChange={(value) => change({ startsAt: value })} /></div>
                  <div className="space-y-1.5 text-sm font-medium"><label htmlFor="builder-close">{label('Close (Cairo time)', 'القفل بتوقيت القاهرة')}</label><DateTimePicker id="builder-close" locale={locale} timeZone="Africa/Cairo" value={draft.endsAt} onChange={(value) => change({ endsAt: value })} /></div>
                </div>
                <QuizResumeSetting isAr={isAr} allowResume={draft.allowResume} onChange={(allowResume) => change({ allowResume })} />
                <fieldset className="space-y-3 rounded-xl border border-border p-4">
                  <legend className="px-1 text-sm font-semibold">{label('Question delivery', 'توزيع الأسئلة')}</legend>
                  <div className="flex flex-wrap gap-2">
                    <Button id="builder-delivery" aria-pressed={!draft.randomizeQuestions} variant={!draft.randomizeQuestions ? 'default' : 'outline'} onClick={() => change({ randomizeQuestions: false })}>{label('Fixed', 'ثابت')}</Button>
                    <Button aria-pressed={draft.randomizeQuestions} variant={draft.randomizeQuestions ? 'default' : 'outline'} onClick={() => change({ randomizeQuestions: true })}>{label('Random per student', 'عشوائي لكل طالب')}</Button>
                  </div>
                  {draft.randomizeQuestions && <>
                    <p className="text-sm text-muted-foreground">
                      {label('Choose how many questions to draw from each row. Students can get different questions with the same total marks.',
                        'حدّد عدد الأسئلة اللي يتسحب من كل صف. الأسئلة ممكن تختلف بين الطلاب، وإجمالي الدرجات ثابت.')}
                    </p>
                    <div className="grid gap-4 sm:grid-cols-2">
                      {TYPES.map((type) => {
                        const typeLabel = type === 'mcq' ? label('Multiple choice', 'اختيار من متعدد') : label('True or false', 'صح أم خطأ');
                        const countLabel = label('Questions to draw', 'عدد الأسئلة المطلوبة');
                        const typeMarks = marksForType(type);
                        return <div key={type} className="space-y-2">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                            <p className="text-sm font-semibold">{typeLabel}</p>
                            <p className="text-xs text-muted-foreground">{countLabel}</p>
                          </div>
                          {!typeMarks.length && <p className="text-xs text-muted-foreground">{label('Add questions of this type to set their count.', 'أضف أسئلة من النوع ده عشان تحدد عددها.')}</p>}
                          {typeMarks.map((points) => {
                            const count = quotaCount(type, points);
                            const available = pool(type, points).length;
                            const overLimit = count > available;
                            const limited = count > 0 && !overLimit && available < count * 3;
                            const inputId = `builder-quota-${type}-${points}`;
                            const pointsLabel = points === 1 ? label('1 mark per question', 'درجة لكل سؤال')
                              : points === 0.5 ? label('Half a mark per question', 'نصف درجة لكل سؤال')
                                : points === 0.25 ? label('Quarter of a mark per question', 'ربع درجة لكل سؤال')
                                  : label(`${points} marks per question`, `${points} درجة لكل سؤال`);
                            return <label key={points} className="flex items-center justify-between gap-2 text-sm">
                              <span className="min-w-0">
                                <span className="block">{pointsLabel}</span>
                                <small id={`${inputId}-available`} className="block text-muted-foreground">
                                  {label(`${available} available in this quiz`, `المتاح في الكويز ${available}`)}
                                  {limited && <span className="text-amber-600 dark:text-amber-400"> · {label('Limited variety', 'تنوع محدود')}</span>}
                                  {overLimit && <span className="block text-destructive">{label('The requested count exceeds availability.', 'العدد المطلوب أكبر من المتاح.')}</span>}
                                </small>
                              </span>
                              <Input id={inputId} aria-label={`${countLabel} · ${typeLabel} · ${pointsLabel}`} aria-describedby={`${inputId}-available`}
                                aria-invalid={overLimit} type="number" min={0} max={50} className="w-20 shrink-0" value={count} onChange={(event) => {
                                  const nextCount = Math.max(0, Math.min(50, Math.trunc(Number(event.target.value))));
                                  const deliveryQuotas = draft.deliveryQuotas.filter((quota) => quota.type !== type || quota.points !== points);
                                  if (nextCount) deliveryQuotas.push({ type, points, count: nextCount });
                                  change({ deliveryQuotas });
                                }} />
                            </label>;
                          })}
                        </div>;
                      })}
                    </div>
                  </>}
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
              {!locked && warnings.length > 0 && <ul className="space-y-1 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm">
                {warnings.map((warning) => <li key={warning.target}><Button className="h-auto whitespace-normal p-1 text-start text-destructive" variant="link" onClick={() => goToIssue(warning)}><TriangleAlert className="size-4 shrink-0" aria-hidden="true" />{warning.message}</Button></li>)}
              </ul>}
              {draft.randomizeQuestions && <p className="text-sm text-muted-foreground">{label('Sample paper with the selected quotas.', 'نموذج معاينة حسب التوزيع المحدد.')}</p>}
              <QuizSections questions={delivered} version={2} isAr={isAr} renderQuestion={(item, _index, number) =>
                <AuthorQuizQuestionCard key={item.id} question={item} courseId={draft.courseId} number={number} isAr={isAr} />} />
            </div>}
          </section>
        </div>
      </fieldset>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <Button variant="outline" disabled={uploading || recovery !== undefined || status === 'saving' || Boolean(releaseConflict)} onClick={() => void save(false)}>
          <Save className="size-4" aria-hidden />{locked ? label('Save release settings', 'حفظ إعدادات الإعلان') : label('Save draft', 'حفظ المسودة')}
        </Button>
        {step < 3 ? <Button disabled={uploading || status === 'saving'} onClick={() => setStep(step + 1)}>{label('Next step', 'الخطوة التالية')}</Button> : !locked && <>
          <Button disabled={uploading || Boolean(recovery) || status === 'saving'} onClick={() => {
            if (warnings[0]) goToIssue(warnings[0]);
            else setPublishOpen(true);
          }}>
            <Send className="size-4" aria-hidden />{label('Publish quiz', 'نشر الاختبار')}
          </Button>
        </>}
      </footer>
      <div className="fixed end-4 bottom-[calc(1rem_+_env(safe-area-inset-bottom))] z-30 flex max-w-[calc(100vw_-_2rem)] flex-col-reverse items-end gap-2">
        <Button type="button" id={`${summaryId}-toggle`} aria-expanded={summaryOpen} aria-controls={summaryId}
          variant="outline" className="min-h-11 max-w-full border-primary/40 bg-card text-foreground shadow-lg hover:border-primary/60 hover:bg-card"
          onClick={() => setSummaryOpen((open) => !open)}>
          <ClipboardList className="size-5! text-primary" aria-hidden="true" />
          {label('Quiz summary', 'ملخص الاختبار')}
          {summaryOpen ? <ChevronDown className="size-4 text-primary" aria-hidden="true" /> : <ChevronUp className="size-4 text-primary" aria-hidden="true" />}
        </Button>
        <aside id={summaryId} aria-labelledby={`${summaryId}-toggle`} hidden={!summaryOpen} tabIndex={0}
          className="max-h-[min(18rem,45dvh)] w-[min(21rem,calc(100vw_-_2rem))] overflow-y-auto rounded-2xl border border-border bg-card p-4 shadow-lg focus-visible:outline-2 focus-visible:outline-primary">
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 text-sm [&_dd]:text-end [&_dd]:tabular-nums">
            <dt>{label('Course', 'المقرر')}</dt><dd><bdi>{course?.code ?? quiz?.courseCode ?? '—'}</bdi></dd>
            <dt>{label('Multiple choice', 'اختيار من متعدد')}</dt><dd>{counts[0]}</dd>
            <dt>{label('True or false', 'صح أم خطأ')}</dt><dd>{counts[1]}</dd>
            <dt>{label('Total questions', 'إجمالي الأسئلة')}</dt><dd>{totalCount}</dd>
            <dt>{label('Total marks', 'إجمالي الدرجات')}</dt><dd className="font-semibold">{marks}</dd>
            <dt>{label('Delivery', 'التوزيع')}</dt><dd>{draft.randomizeQuestions ? label('Random', 'عشوائي') : label('Fixed', 'ثابت')}</dd>
          </dl>
        </aside>
      </div>
      <Dialog open={questionPreview} onOpenChange={setQuestionPreview}>
        <DialogContent flush dir={isAr ? 'rtl' : 'ltr'} className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{label('Preview question', 'معاينة السؤال')}</DialogTitle>
            <DialogDescription className="sr-only">{label('Question and answer layout', 'عرض السؤال والاختيارات')}</DialogDescription>
          </DialogHeader>
          <DialogBody>{question && <AuthorQuizQuestionCard question={question} courseId={draft.courseId} isAr={isAr} />}</DialogBody>
        </DialogContent>
      </Dialog>
      <ConfirmDialog dir={isAr ? 'rtl' : 'ltr'} open={publishOpen} onOpenChange={setPublishOpen}
        title={label('Publish this quiz?', 'نشر الاختبار؟')}
        description={label('Publishing locks the questions, delivery and timing.', 'النشر بيثبّت الأسئلة وطريقة التوزيع والمواعيد.')}
        confirmLabel={label('Publish', 'نشر')} cancelLabel={label('Cancel', 'إلغاء')} destructive={false} onConfirm={() => void save(true)} />
      <ConfirmDialog dir={isAr ? 'rtl' : 'ltr'} open={leave} onOpenChange={setLeave}
        title={label('Leave the editor?', 'مغادرة المحرر؟')}
        description={label('Your latest changes have not been saved to the server.', 'آخر تغييراتك لسه ما اتحفظتش على الخادم.')}
        confirmLabel={label('Leave', 'مغادرة')} cancelLabel={label('Keep editing', 'متابعة التعديل')} onConfirm={goBack} />
      <ConfirmDialog dir={isAr ? 'rtl' : 'ltr'} open={Boolean(courseChange)} onOpenChange={(open) => { if (!open) setCourseChange(''); }}
        title={label('Change course and clear questions?', 'تغيير المقرر ومسح الأسئلة؟')}
        description={label('The current question selection belongs to the previous course.', 'الأسئلة الحالية مرتبطة بالمقرر السابق.')}
        confirmLabel={label('Change course', 'تغيير المقرر')} cancelLabel={label('Cancel', 'إلغاء')}
        onConfirm={() => { change({ courseId: courseChange, questions: [] }); setRemoved(undefined); setSelectedId(''); }} />
    </section>
  );
}
