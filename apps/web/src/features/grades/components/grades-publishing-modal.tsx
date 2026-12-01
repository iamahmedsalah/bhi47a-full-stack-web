"use client";

import { HelpNote } from "@/components/ui/help-note";
import { useEffect, useId, useRef, useState } from "react";
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Eye,
  EyeOff,
  CircleCheck,
  ClipboardCheck,
  LockKeyhole,
  Trash2,
  CalendarClock,
  GraduationCap,
  Layers,
  SlidersHorizontal,
  ShieldCheck,
  Save,
  RotateCcw,
  Globe,
  BookOpen,
} from "lucide-react";
import { toast } from "sonner";
import {
  STUDENT_RESULT_EXAM_TYPES,
  type ExamType,
  type GradeVisibilityRule,
} from "@student-portal/shared";
import { useAuth } from "@/providers/auth-provider";
import { getApiErrorMessage } from "@/lib/api";
import { cairoDateTimeToIso, toCairoDateTimeLocal } from "@/lib/cairo-time";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateTimePicker } from "@/components/ui/date-time-picker";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  getGradesSettings,
  updateGradesSettings,
  type GradesSettingsData,
} from "../api";
import { ControlReleasePanel } from "./control-release-panel";

const gradesSettingsKey = ["grades-settings"] as const;

export function GradesPublishingModal({
  open,
  onOpenChange,
  isAr = true,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isAr?: boolean;
}) {
  const { user } = useAuth();
  const canManage =
    user?.role === "admin" ||
    Boolean(user?.permissions?.includes("grades.visibility.manage"));
  const canPublish =
    user?.role === "admin" ||
    Boolean(user?.permissions?.includes("grades.publish"));
  if (!canManage) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        flush
        dir={isAr ? "rtl" : "ltr"}
        className="max-h-[90dvh] max-w-3xl bg-background motion-reduce:animate-none"
      >
        <GradesPublishingWorkspace
          open={open}
          isAr={isAr}
          canPublish={canPublish}
        />
      </DialogContent>
    </Dialog>
  );
}

function GradesPublishingWorkspace({
  open,
  isAr,
  canPublish,
}: {
  open: boolean;
  isAr: boolean;
  canPublish: boolean;
}) {
  const id = useId();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: gradesSettingsKey,
    queryFn: getGradesSettings,
    enabled: open,
  });
  const [selectedTab, setTab] = useState("general");
  const tab =
    !canPublish && selectedTab === "releases" ? "general" : selectedTab;
  const [releasesVisited, setReleasesVisited] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [scheduleDraft, setScheduleDraft] = useState<{
    openAt: string;
    closeAt: string;
  }>();
  const [scheduleError, setScheduleError] = useState("");
  const [courseCode, setCourseCode] = useState("");
  const [studentCode, setStudentCode] = useState("");
  const [examType, setExamType] = useState("midterm");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open]);
  const tr = (ar: string, en: string) => (isAr ? ar : en);
  const labels: Record<string, string> = {
    all: tr("كل المكوّنات", "All components"),
    coursework: tr("أعمال السنة", "Coursework"),
    midterm: tr("الميدترم", "Midterm"),
    final: tr("النهائي", "Final"),
    quiz: tr("الاختبارات القصيرة", "Quizzes"),
    practical: tr("العملي", "Practical"),
    oral: tr("الشفوي", "Oral"),
  };
  const mutation = useMutation({
    mutationKey: gradesSettingsKey,
    mutationFn: (patch: Partial<GradesSettingsData>) =>
      updateGradesSettings(patch),
    onSuccess: (data, patch) => {
      client.setQueryData(gradesSettingsKey, data);
      if ("gradesOpenAt" in patch || "gradesCloseAt" in patch) {
        setScheduleDraft(undefined);
        setScheduleError("");
      }
      void client.invalidateQueries({ queryKey: ["student-results"] });
      void client.invalidateQueries({ queryKey: ["student-results-status"] });
      toast.success(tr("تم حفظ إتاحة النتائج", "Results visibility saved"));
    },
    onError: (error) =>
      toast.error(
        getApiErrorMessage(
          error,
          tr("تعذر حفظ الإعدادات", "Unable to save settings"),
        ),
      ),
  });
  const settings = query.data;
  const openAt =
    scheduleDraft?.openAt ??
    toCairoDateTimeLocal(settings?.gradesOpenAt ?? undefined);
  const closeAt =
    scheduleDraft?.closeAt ??
    toCairoDateTimeLocal(settings?.gradesCloseAt ?? undefined);
  const busy = useIsMutating({ mutationKey: gradesSettingsKey }) > 0;
  const levels = settings?.gradesPublishedLevels ?? ["1", "2", "3", "4"];
  const types = (
    settings?.gradesPublishedExamTypes ?? STUDENT_RESULT_EXAM_TYPES
  ).filter((type) => STUDENT_RESULT_EXAM_TYPES.includes(type));
  const rules = (settings?.gradesVisibilityRules ?? []).filter(
    (rule) =>
      !rule.examType || STUDENT_RESULT_EXAM_TYPES.includes(rule.examType),
  );
  const section =
    "min-w-0 space-y-4 rounded-2xl border border-border/70 bg-card/70 p-4 sm:p-5";
  const tabPanel =
    "mt-0 min-w-0 space-y-4 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150";
  const saveWindow = () => {
    const start = openAt ? cairoDateTimeToIso(openAt) : null;
    const end = closeAt ? cairoDateTimeToIso(closeAt) : null;
    if (
      (openAt && !start) ||
      (closeAt && !end) ||
      (start && end && end <= start)
    ) {
      setScheduleError(
        tr(
          "أدخل مواعيد صحيحة بتوقيت القاهرة، والإغلاق بعد الفتح",
          "Enter valid Cairo times; closing must follow opening",
        ),
      );
      return;
    }
    setScheduleError("");
    mutation.mutate({ gradesOpenAt: start, gradesCloseAt: end });
  };
  const setRule = (isVisible: boolean) => {
    if (!courseCode.trim() && !studentCode.trim()) {
      toast.error(
        tr("أدخل كود المقرر أو الطالب", "Enter a course or student code"),
      );
      return;
    }
    const rule: GradeVisibilityRule = {
      courseCode: courseCode.trim().toUpperCase() || undefined,
      studentCode: studentCode.trim() || undefined,
      examType: examType === "all" ? undefined : (examType as ExamType),
      isVisible,
    };
    const rest = rules.filter(
      (r) =>
        r.courseCode !== rule.courseCode ||
        r.studentCode !== rule.studentCode ||
        r.examType !== rule.examType,
    );
    mutation.mutate({ gradesVisibilityRules: [...rest, rule] });
  };
  const windowState = !settings?.gradesSystemOpen
    ? "hidden"
    : settings.gradesOpenAt && now < Date.parse(settings.gradesOpenAt)
      ? "scheduled"
      : settings.gradesCloseAt && now >= Date.parse(settings.gradesCloseAt)
        ? "ended"
        : "open";
  const status = {
    hidden: tr(
      "المفتاح العام مغلق، وجميع النتائج محجوبة",
      "Master switch is off: all results are hidden",
    ),
    scheduled: tr("موعد الفتح لم يأتِ بعد", "The opening time has not arrived"),
    ended: tr("انتهت نافذة عرض النتائج", "The viewing window has ended"),
    open: tr(
      "نافذة العرض مفتوحة حسب نطاق العرض والاستثناءات",
      "Viewing window is open for allowed levels, components and overrides",
    ),
  }[windowState];
  const windowOpen = windowState === "open";
  const StatusIcon = windowOpen
    ? CircleCheck
    : windowState === "hidden"
      ? LockKeyhole
      : CalendarClock;
  const tabs = [
    {
      id: "general",
      label: tr("الإتاحة العامة", "General visibility"),
      Icon: Globe,
    },
    { id: "schedule", label: tr("الجدولة", "Schedule"), Icon: CalendarClock },
    { id: "scope", label: tr("نطاق العرض", "Viewing scope"), Icon: Layers },
    {
      id: "overrides",
      label: tr("الاستثناءات", "Overrides"),
      Icon: SlidersHorizontal,
    },
    ...(canPublish
      ? [
          {
            id: "releases",
            label: tr("إصدارات الكنترول", "Control releases"),
            Icon: ClipboardCheck,
          },
        ]
      : []),
  ];
  return (
    <Tabs
      dir={isAr ? "rtl" : "ltr"}
      value={tab}
      activationMode="manual"
      className="flex min-h-0 flex-col"
      onValueChange={(value) => {
        setTab(value);
        if (value === "releases") setReleasesVisited(true);
        bodyRef.current?.scrollTo({ top: 0 });
      }}
    >
      <DialogHeader className="px-4 pt-4 pb-3 text-start sm:px-6">
        <DialogTitle className="flex items-center gap-2 pe-9 text-lg leading-snug sm:text-xl">
          <span className="shrink-0 rounded-xl border border-primary/25 bg-primary/10 p-2 text-primary">
            <SlidersHorizontal aria-hidden="true" className="size-5" />
          </span>
          {tr("إتاحة النتائج ونشرها", "Results visibility and publication")}
        </DialogTitle>
        <DialogDescription>
          {canPublish
            ? tr(
                "اضبط عرض النتائج للطلاب وراجع إصدارات الكنترول.",
                "Manage student access to results and review Control releases.",
              )
            : tr(
                "اضبط مواعيد عرض النتائج وحدد من يمكنه الاطلاع عليها.",
                "Set viewing times and choose who can see the results.",
              )}
        </DialogDescription>
        {settings && (
          <p
            role="status"
            className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-sm ${
              windowOpen
                ? "border-emerald-500/30 bg-emerald-500/10"
                : "border-amber-500/30 bg-amber-500/10"
            }`}
          >
            <StatusIcon
              aria-hidden="true"
              className={`size-4 shrink-0 ${windowOpen ? "text-emerald-500" : "text-amber-500"}`}
            />
            {status}
          </p>
        )}
        <TabsList
          aria-label={tr(
            "إعدادات إتاحة النتائج",
            "Results visibility settings",
          )}
          className={`grid h-auto w-full grid-cols-2 gap-1 rounded-xl border border-border/70 bg-card/80 ${
            canPublish ? "sm:grid-cols-5" : "sm:grid-cols-4"
          }`}
        >
          {tabs.map(({ id, label, Icon }) => (
            <TabsTrigger
              key={id}
              value={id}
              className={`min-h-10 min-w-0 gap-1.5 whitespace-normal rounded-lg border border-transparent px-2 text-xs leading-snug data-[state=active]:border-primary/30 data-[state=active]:bg-primary/15 data-[state=active]:text-primary motion-reduce:transition-none ${
                id === "releases" ? "col-span-2 sm:col-span-1" : ""
              }`}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </DialogHeader>
      <div
        ref={bodyRef}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6"
      >
        {tab !== "releases" && !settings && (
          <TabsContent value={tab} className={tabPanel}>
            {query.isError ? (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/30 p-4">
                <p role="alert">
                  {tr("تعذر تحميل الإعدادات", "Unable to load settings")}
                </p>
                <Button variant="outline" onClick={() => void query.refetch()}>
                  {tr("إعادة المحاولة", "Retry")}
                </Button>
              </div>
            ) : (
              <p role="status" className="text-sm text-muted-foreground">
                {tr("جارٍ تحميل الإعدادات…", "Loading settings…")}
              </p>
            )}
          </TabsContent>
        )}
        {settings && (
          <>
            <TabsContent value="general" className={tabPanel}>
              <section className="flex min-w-0 flex-col items-start justify-between gap-4 rounded-xl border border-cyan-400/20 bg-cyan-400/5 p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1 space-y-1">
                  <h3 className="flex items-center gap-2 font-bold">
                    <Globe className="h-5 w-5 text-cyan-400" />
                    {tr("الإتاحة العامة للطلاب", "Master student visibility")}
                  </h3>
                  <p className="text-sm leading-6 text-muted-foreground">
                    {tr(
                      "مفتاح واحد لفتح عرض النتائج المنشورة أو حجبها عن الجميع. تظل درجات الكنترول محفوظة في الحالتين.",
                      "One switch opens or hides released results for everyone. Stored Control marks remain intact.",
                    )}
                  </p>
                </div>
                <Button
                  disabled={busy}
                  onClick={() =>
                    mutation.mutate({
                      gradesSystemOpen: !settings.gradesSystemOpen,
                    })
                  }
                >
                  {settings.gradesSystemOpen ? <EyeOff /> : <Eye />}
                  {settings.gradesSystemOpen
                    ? tr("حجب كل النتائج", "Hide all results")
                    : tr("فتح عرض النتائج", "Open results viewing")}
                </Button>
              </section>
              <HelpNote
                title={tr("قواعد ظهور النتائج", "Result visibility rules")}
              >
                <p className="flex items-start gap-2 rounded-xl border border-violet-400/20 bg-violet-400/5 p-3 text-sm leading-6 text-muted-foreground">
                  <ShieldCheck className="h-5 w-5 shrink-0 text-violet-400" />
                  {tr(
                    "تظهر النتائج المعتمدة والمنشورة فقط. الإتاحة لا تعتمد المسودات. إغلاق المفتاح العام أو انتهاء الموعد يحجب الجميع، حتى الاستثناءات.",
                    "Only approved, published results can appear. Visibility does not approve drafts. The master switch and closing deadline override every exception.",
                  )}
                </p>
              </HelpNote>
            </TabsContent>
            <TabsContent value="schedule" className={tabPanel}>
              <section className={section}>
                <h3 className="flex items-center gap-2 font-bold">
                  <CalendarClock className="h-5 w-5 text-cyan-400" />
                  {tr(
                    "الفتح والإغلاق التلقائي — توقيت القاهرة",
                    "Automatic opening and closing — Cairo time",
                  )}
                </h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="min-w-0 space-y-1.5">
                    <label htmlFor={`${id}-opening`}>
                      {tr("موعد الفتح", "Opening time")}
                    </label>
                    <DateTimePicker
                      id={`${id}-opening`}
                      locale={isAr ? "ar" : "en"}
                      timeZone="Africa/Cairo"
                      disabled={busy}
                      className="w-full min-w-0"
                      placeholder={tr("اختر موعد الفتح", "Choose opening time")}
                      value={openAt}
                      isError={Boolean(scheduleError)}
                      onChange={(value) => {
                        setScheduleDraft({ openAt: value, closeAt });
                        setScheduleError("");
                      }}
                    />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <label htmlFor={`${id}-closing`}>
                      {tr("موعد الإغلاق", "Closing time")}
                    </label>
                    <DateTimePicker
                      id={`${id}-closing`}
                      locale={isAr ? "ar" : "en"}
                      timeZone="Africa/Cairo"
                      disabled={busy}
                      className="w-full min-w-0"
                      placeholder={tr(
                        "اختر موعد الإغلاق",
                        "Choose closing time",
                      )}
                      value={closeAt}
                      isError={Boolean(scheduleError)}
                      onChange={(value) => {
                        setScheduleDraft({ openAt, closeAt: value });
                        setScheduleError("");
                      }}
                    />
                  </div>
                </div>
                {scheduleError && (
                  <p role="alert" className="text-sm text-destructive">
                    {scheduleError}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy} onClick={saveWindow}>
                    <Save className="h-4 w-4" />
                    {tr("حفظ المواعيد", "Save schedule")}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      mutation.mutate({
                        gradesOpenAt: null,
                        gradesCloseAt: null,
                      })
                    }
                  >
                    {tr("إلغاء المواعيد", "Clear schedule")}
                    <RotateCcw className="h-4 w-4" />
                  </Button>
                </div>
              </section>
            </TabsContent>
            <TabsContent value="scope" className={tabPanel}>
              <section className={section}>
                <h3 className="flex items-center gap-2 font-bold">
                  <GraduationCap className="h-5 w-5 text-cyan-400" />
                  {tr(
                    "المستويات المتاح عرض مقرراتها",
                    "Levels with visible course results",
                  )}
                </h3>
                <Select
                  value={settings.gradesLevelBasis ?? "course"}
                  disabled={busy}
                  onValueChange={(value) =>
                    mutation.mutate({
                      gradesLevelBasis: value as "student" | "course",
                    })
                  }
                >
                  <SelectTrigger
                    aria-label={tr(
                      "أساس إتاحة المستوى",
                      "Level visibility basis",
                    )}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent dir={isAr ? "rtl" : "ltr"}>
                    <SelectItem value="student">
                      {tr(
                        "حسب مستوى الطالب الحالي",
                        "By current student level",
                      )}
                    </SelectItem>
                    <SelectItem value="course">
                      {tr("حسب مستوى المقرر", "By course level")}
                    </SelectItem>
                  </SelectContent>
                </Select>
                <HelpNote
                  title={tr(
                    "مثال على إتاحة المستويات",
                    "Level visibility example",
                  )}
                >
                  <p className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-3 text-xs leading-6 text-muted-foreground">
                    {settings.gradesLevelBasis !== "student"
                      ? tr(
                          "مثال: المقرر 111 من المستوى الأول يظهر لأي طالب مسجّل به عند إتاحة المستوى الأول، حتى لو مستواه الحالي الثالث.",
                          "Example: Level 1 course 111 can appear for an enrolled Level 3 student when Level 1 is allowed.",
                        )
                      : tr(
                          "الإتاحة هنا تتبع مستوى الطالب الحالي. طالب المستوى الثالث لن يرى المقرر 111 إذا كان المتاح الأول والثاني فقط. اختر «حسب مستوى المقرر» إن أردت إتاحة المقرر لكل المسجّلين به.",
                          "These settings follow the current student level. A Level 3 student cannot see course 111 when only Levels 1 and 2 are allowed. Choose course level to allow enrolled students by the course level instead.",
                        )}
                  </p>
                </HelpNote>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      mutation.mutate({
                        gradesPublishedLevels: ["1", "2", "3", "4"],
                      })
                    }
                  >
                    <Eye className="h-4 w-4" />
                    {tr("إتاحة كل المستويات", "Allow all levels")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      mutation.mutate({ gradesPublishedLevels: [] })
                    }
                  >
                    <EyeOff className="h-4 w-4" />
                    {tr("حجب كل المستويات", "Hide all levels")}
                  </Button>
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                  {["1", "2", "3", "4"].map((level) => (
                    <Button
                      key={level}
                      className="h-auto min-h-14 whitespace-normal justify-start px-3 py-3 text-start text-xs sm:text-sm"
                      disabled={busy}
                      variant={levels.includes(level) ? "default" : "outline"}
                      aria-pressed={levels.includes(level)}
                      onClick={() =>
                        mutation.mutate({
                          gradesPublishedLevels: levels.includes(level)
                            ? levels.filter((l) => l !== level)
                            : [...levels, level],
                        })
                      }
                    >
                      {levels.includes(level) ? (
                        <Eye className="h-4 w-4 shrink-0" />
                      ) : (
                        <EyeOff className="h-4 w-4 shrink-0" />
                      )}
                      {tr("المستوى", "Level")} {level} —{" "}
                      {levels.includes(level)
                        ? tr("متاح", "Allowed")
                        : tr("محجوب", "Hidden")}
                    </Button>
                  ))}
                </div>
              </section>
              <section className={section}>
                <h3 className="flex items-center gap-2 font-bold">
                  <Layers className="h-5 w-5 text-cyan-400" />
                  {tr(
                    "إتاحة المكوّنات لجميع الطلاب المسموح لهم",
                    "Component visibility for allowed students",
                  )}
                </h3>
                <HelpNote
                  title={tr(
                    "أعمال السنة والكويزات",
                    "Coursework and instructor quizzes",
                  )}
                >
                  <p className="text-xs leading-6 text-muted-foreground">
                    {tr(
                      "اختر إظهار الميدترم أو النهائي. أعمال السنة مخفية عن الطالب دائمًا وتُحتسب في المجموع الرسمي. إتاحة الكويزات من اختصاص دكتور المقرر.",
                      "Choose midterm or final visibility. Coursework is always hidden from students and counts toward the official total. Instructors control quiz visibility.",
                    )}
                  </p>
                </HelpNote>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {STUDENT_RESULT_EXAM_TYPES.map((type) => (
                    <Button
                      key={type}
                      className="h-auto min-h-12 whitespace-normal justify-start text-xs sm:text-sm"
                      disabled={busy}
                      aria-pressed={types.includes(type)}
                      variant={types.includes(type) ? "default" : "outline"}
                      onClick={() =>
                        mutation.mutate({
                          gradesPublishedExamTypes: types.includes(type)
                            ? types.filter((t) => t !== type)
                            : [...types, type],
                        })
                      }
                    >
                      {types.includes(type) ? (
                        <Eye className="h-4 w-4 shrink-0" />
                      ) : (
                        <EyeOff className="h-4 w-4 shrink-0" />
                      )}
                      {labels[type]} —{" "}
                      {types.includes(type)
                        ? tr("متاح", "Visible")
                        : tr("محجوب", "Hidden")}
                    </Button>
                  ))}
                </div>
              </section>
            </TabsContent>
            <TabsContent value="overrides" className={tabPanel}>
              <section className={section}>
                <h3 className="flex items-center gap-2 font-bold">
                  <SlidersHorizontal className="h-5 w-5 text-cyan-400" />
                  {tr("استثناء لمقرر أو طالب", "Course or student override")}
                </h3>
                <HelpNote
                  title={tr("كيف تعمل الاستثناءات؟", "How overrides work")}
                >
                  <p className="text-sm text-muted-foreground">
                    {tr(
                      "الكودان معًا يحددان طالبًا في مقرر بعينه. آخر استثناء مطابق هو المعتمد، ولا يتجاوز الإغلاق أو المستوى أو المواعيد.",
                      "Both codes target a student in one course. The last matching rule wins; master, level and time restrictions still apply.",
                    )}
                  </p>
                </HelpNote>
                <div className="grid gap-2 sm:grid-cols-3">
                  <Input
                    aria-label={tr("كود المقرر", "Course code")}
                    placeholder={tr("كود المقرر", "Course code")}
                    dir="ltr"
                    value={courseCode}
                    onChange={(e) => setCourseCode(e.target.value)}
                    maxLength={80}
                  />
                  <Input
                    aria-label={tr("كود الطالب", "Student code")}
                    placeholder={tr("كود الطالب", "Student code")}
                    dir="ltr"
                    value={studentCode}
                    onChange={(e) => setStudentCode(e.target.value)}
                    maxLength={32}
                  />
                  <Select value={examType} onValueChange={setExamType}>
                    <SelectTrigger
                      aria-label={tr("مكوّن الاستثناء", "Override component")}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent dir={isAr ? "rtl" : "ltr"}>
                      {["all", ...STUDENT_RESULT_EXAM_TYPES].map((type) => (
                        <SelectItem key={type} value={type}>
                          {labels[type]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy} onClick={() => setRule(true)}>
                    <Eye className="h-4 w-4" />
                    {tr("إظهار المطابق", "Show matching results")}
                  </Button>
                  <Button
                    disabled={busy}
                    variant="outline"
                    onClick={() => setRule(false)}
                  >
                    <EyeOff className="h-4 w-4" />
                    {tr("حجب المطابق", "Hide matching results")}
                  </Button>
                </div>
                {rules.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    {tr(
                      "لا توجد استثناءات مضافة.",
                      "No overrides have been added.",
                    )}
                  </p>
                )}
                {rules.map((rule, index) => (
                  <div
                    key={index}
                    className="flex items-center justify-between gap-2 rounded-lg border p-2 text-sm"
                  >
                    <span className="min-w-0 break-all">
                      <bdi>{rule.courseCode || "—"}</bdi> /{" "}
                      <bdi>{rule.studentCode || "—"}</bdi> ·{" "}
                      {labels[rule.examType ?? "all"]} ·{" "}
                      {rule.isVisible
                        ? tr("إظهار", "Visible")
                        : tr("حجب", "Hidden")}
                    </span>
                    <Button
                      variant="ghost"
                      disabled={busy}
                      aria-label={`${tr("حذف الاستثناء", "Remove override")} ${index + 1}`}
                      onClick={() =>
                        mutation.mutate({
                          gradesVisibilityRules: rules.filter(
                            (_, i) => i !== index,
                          ),
                        })
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </section>
            </TabsContent>
          </>
        )}
        {canPublish && releasesVisited && (
          <TabsContent
            value="releases"
            forceMount
            className={`${tabPanel} data-[state=inactive]:hidden`}
          >
            <HelpNote
              title={tr(
                "الاعتماد والنشر خطوتان منفصلتان",
                "Approval and publication are separate",
              )}
            >
              <p className="flex gap-2 rounded-xl border border-sky-400/20 bg-sky-400/5 p-3 text-sm text-muted-foreground">
                <BookOpen className="h-5 w-5 shrink-0 text-sky-400" />
                {tr(
                  "بعد اعتماد الكشف، عاين الإصدار وانشره. راجع تبويب نطاق العرض للتأكد من إتاحة المستوى والمكوّن للطلاب.",
                  "After approving the sheet, preview and publish the release. Check Viewing scope to allow the level and component for students.",
                )}
              </p>
            </HelpNote>
            <ControlReleasePanel locale={isAr ? "ar" : "en"} />
          </TabsContent>
        )}
      </div>
      <DialogFooter className="px-4 sm:px-6">
        <DialogClose asChild>
          <Button variant="outline" className="px-8">
            {tr("إغلاق", "Close")}
          </Button>
        </DialogClose>
      </DialogFooter>
    </Tabs>
  );
}
