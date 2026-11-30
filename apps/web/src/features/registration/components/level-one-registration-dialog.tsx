import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import api, { getApiErrorMessage } from "@/lib/api";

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
  studentCodes,
  onClose,
  onRegistered,
}: {
  studentCodes: string[];
  onClose: () => void;
  onRegistered: () => void;
}) {
  const ar = useLocale() === "ar";
  const t = useTranslations("levelOneRegistration");
  const common = useTranslations("common");
  const [academicYear, setYear] = useState("");
  const [semester, setSemester] = useState<Semester>("first");
  const [courseCodes, setCourseCodes] = useState<string[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const scope = { studentCodes, academicYear, semester };
  const options = useQuery({
    queryKey: ["level-one-registration-options", scope],
    enabled: Boolean(
      academicYear && studentCodes.length && studentCodes.length <= 500,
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
          <DialogDescription>
            {t("description", { count: studentCodes.length })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {!completed && (
            <>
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
              {studentCodes.length > 500 && <p role="alert">{t("limit")}</p>}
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
