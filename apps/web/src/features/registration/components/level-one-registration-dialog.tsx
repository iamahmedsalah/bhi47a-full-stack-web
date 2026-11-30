import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { X } from "lucide-react";
import { type Semester, SEMESTER_VALUES } from "@student-portal/shared";
import { AcademicYearSelect } from "@/components/ui/academic-year-select";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import api, { getApiErrorMessage } from "@/lib/api";
import {
  listStudents,
  studentKeys,
  type Student,
} from "@/features/students/api";
import { getStudentDisplayNames } from "@/features/students/student-name";
import { useDebouncedSearch } from "@/hooks/use-debounced-search";

type SelectedStudent = Pick<
  Student,
  "studentCode" | "fullName" | "fullNameAr" | "fullNameEn"
>;
const MAX_STUDENTS = 500;

type StudentStatus =
  | "eligible"
  | "ineligible"
  | "existing"
  | "no_courses"
  | "registered"
  | "invalid_courses"
  | "limits_exceeded";

interface StudentOutcome {
  studentCode: string;
  status: StudentStatus;
}

interface RegistrationOptions {
  courses: Array<{
    code: string;
    name: string;
    nameAr?: string;
    nameEn?: string;
    creditHours: number;
  }>;
  students: StudentOutcome[];
}

export function LevelOneRegistrationDialog({
  initialStudents,
  onClose,
  onRegistered,
}: {
  initialStudents: SelectedStudent[];
  onClose: () => void;
  onRegistered: () => void;
}) {
  const locale = useLocale();
  const ar = locale === "ar";
  const t = useTranslations("levelOneRegistration");
  const common = useTranslations("common");
  const [academicYear, setYear] = useState("");
  const [semester, setSemester] = useState<Semester>("first");
  const [courseCodes, setCourseCodes] = useState<string[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [selectedStudents, setSelectedStudents] = useState(initialStudents);
  const [search, setSearch] = useState("");
  const [searchDraft, updateSearch] = useDebouncedSearch(search, setSearch);
  const studentCodes = selectedStudents.map((student) => student.studentCode);
  const showSearch = Boolean(searchDraft.trim()) && !reviewing;
  const searchReady = showSearch && searchDraft.trim() === search.trim();
  const searchParams = {
    search: search.trim(),
    level: "1",
    enrollmentStatus: "active",
    limit: 10,
  };
  const students = useQuery({
    queryKey: studentKeys.list(searchParams),
    enabled: searchReady && selectedStudents.length < MAX_STUDENTS,
    queryFn: () => listStudents(searchParams),
  });
  const availableStudents =
    students.data?.items.filter(
      (student) => !studentCodes.includes(student.studentCode),
    ) ?? [];
  const scope = { studentCodes, academicYear, semester };
  const options = useQuery({
    queryKey: ["level-one-registration-options", scope],
    enabled: Boolean(
      academicYear &&
      studentCodes.length &&
      studentCodes.length <= MAX_STUDENTS,
    ),
    retry: false,
    queryFn: async () =>
      (
        await api.post<RegistrationOptions>(
          "/admin/registrations/level-one/options",
          scope,
        )
      ).data,
  });
  const registration = useMutation({
    mutationFn: async () =>
      (
        await api.post<{ results: StudentOutcome[] }>(
          "/admin/registrations/level-one",
          { ...scope, courseCodes },
        )
      ).data,
    onSuccess: onRegistered,
  });
  const selectedCourses =
    options.data?.courses.filter(({ code }) => courseCodes.includes(code)) ??
    [];
  const completed = registration.data?.results;
  const busy = registration.isPending;
  const selectable =
    !options.isFetching &&
    selectedCourses.length > 0 &&
    selectedCourses.length === courseCodes.length;
  const outcomes =
    completed ??
    options.data?.students.filter(
      ({ status }) => reviewing || status !== "eligible",
    ) ??
    [];

  function editScope() {
    setCourseCodes([]);
    setReviewing(false);
    registration.reset();
  }

  function changeStudents(students: SelectedStudent[]) {
    editScope();
    setSelectedStudents(students);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent flush dir={ar ? "rtl" : "ltr"} className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {!completed && (
            <>
              {!reviewing && (
                <div className="space-y-2">
                  <Label htmlFor="level-one-students">
                    {t("searchStudents")}
                  </Label>
                  <Input
                    id="level-one-students"
                    value={searchDraft}
                    onChange={(event) => updateSearch(event.target.value)}
                    placeholder={t("searchPlaceholder")}
                    disabled={studentCodes.length >= MAX_STUDENTS}
                    dir="auto"
                  />
                  {showSearch && studentCodes.length < MAX_STUDENTS && (
                    <>
                      {(!searchReady || students.isFetching) && (
                        <p role="status">{common("loading")}</p>
                      )}
                      {searchReady && students.isError && (
                        <p role="alert" className="text-destructive">
                          {t("searchError")}
                        </p>
                      )}
                      {searchReady &&
                        students.isSuccess &&
                        (availableStudents.length > 0 ? (
                          <ul
                            className="space-y-1"
                            aria-label={t("searchResults")}
                          >
                            {availableStudents.map((student) => (
                              <li key={student.studentCode}>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  className="min-h-11 w-full justify-start"
                                  onClick={() => {
                                    changeStudents([
                                      ...selectedStudents,
                                      student,
                                    ]);
                                    updateSearch("", true);
                                  }}
                                >
                                  <bdi>
                                    {
                                      getStudentDisplayNames(locale, student)
                                        .primary
                                    }
                                  </bdi>
                                  <bdi className="text-muted-foreground">
                                    {student.studentCode}
                                  </bdi>
                                </Button>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p role="status">{t("noStudents")}</p>
                        ))}
                    </>
                  )}
                  <p className="text-sm font-medium">
                    {t("selectedStudents", { count: studentCodes.length })}
                  </p>
                  {selectedStudents.length > 0 && (
                    <ul className="max-h-40 space-y-1 overflow-y-auto">
                      {selectedStudents.map((student) => (
                        <li
                          key={student.studentCode}
                          className="flex items-center justify-between gap-2 text-sm"
                        >
                          <span className="min-w-0 break-words">
                            <bdi>
                              {getStudentDisplayNames(locale, student).primary}
                            </bdi>{" "}
                            <bdi className="text-muted-foreground">
                              {student.studentCode}
                            </bdi>
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={t("removeStudent", {
                              code: student.studentCode,
                            })}
                            onClick={() =>
                              changeStudents(
                                selectedStudents.filter(
                                  (selected) =>
                                    selected.studentCode !==
                                    student.studentCode,
                                ),
                              )
                            }
                          >
                            <X className="size-4" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {studentCodes.length >= MAX_STUDENTS && (
                    <p role="status">{t("limit")}</p>
                  )}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <AcademicYearSelect
                  value={academicYear}
                  defaultToCurrent
                  disabled={busy || reviewing}
                  onChange={(year) => {
                    editScope();
                    setYear(year);
                  }}
                />
                <div className="space-y-1.5">
                  <Label htmlFor="level-one-semester">{t("semester")}</Label>
                  <Select
                    value={semester}
                    disabled={busy || reviewing}
                    onValueChange={(value) => {
                      editScope();
                      setSemester(value as Semester);
                    }}
                  >
                    <SelectTrigger id="level-one-semester">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent dir={ar ? "rtl" : "ltr"}>
                      {SEMESTER_VALUES.map((value) => (
                        <SelectItem key={value} value={value}>
                          {t(value)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {options.isFetching && <p role="status">{t("loading")}</p>}
              {options.isError && (
                <p role="alert" className="text-destructive">
                  {getApiErrorMessage(options.error, t("loadError"))}
                </p>
              )}
              {options.data?.courses.length === 0 && (
                <p role="status">{t("noCommonCourses")}</p>
              )}
              {Boolean(options.data?.courses.length) && (
                <fieldset className="space-y-2">
                  <legend className="mb-2 text-sm font-medium">
                    {reviewing ? t("review") : t("courses")}
                  </legend>
                  {(reviewing
                    ? selectedCourses
                    : (options.data?.courses ?? [])
                  ).map((course) => (
                    <label
                      key={course.code}
                      className="flex min-h-11 items-center gap-3 rounded-lg border px-3 py-2 text-sm"
                    >
                      {!reviewing && (
                        <Checkbox
                          checked={courseCodes.includes(course.code)}
                          onCheckedChange={(checked) =>
                            setCourseCodes((codes) =>
                              checked === true
                                ? [...codes, course.code]
                                : codes.filter((code) => code !== course.code),
                            )
                          }
                        />
                      )}
                      <bdi>{course.code}</bdi>
                      <span>
                        {(ar ? course.nameAr : course.nameEn) || course.name}
                      </span>
                    </label>
                  ))}
                </fieldset>
              )}
            </>
          )}
          {busy && <p role="status">{t("saving")}</p>}
          {registration.isError && (
            <p role="alert" className="text-destructive">
              {getApiErrorMessage(registration.error, t("saveError"))}
            </p>
          )}
          {outcomes.length > 0 && (
            <ul className="space-y-1 text-sm" aria-label={t("outcomes")}>
              {outcomes.map(({ studentCode, status }) => (
                <li key={studentCode}>
                  <bdi>{studentCode}</bdi> · {t(`statuses.${status}`)}
                </li>
              ))}
            </ul>
          )}
        </DialogBody>
        <DialogFooter>
          {!completed && (
            <Button
              disabled={busy || !selectable}
              onClick={() =>
                reviewing ? registration.mutate() : setReviewing(true)
              }
            >
              {reviewing ? t("confirm") : t("review")}
            </Button>
          )}
          {reviewing && !completed && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setReviewing(false)}
            >
              {t("back")}
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {completed ? t("close") : common("cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
