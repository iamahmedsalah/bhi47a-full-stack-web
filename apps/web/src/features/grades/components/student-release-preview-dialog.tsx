import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2, Monitor, Smartphone } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Semester } from "@student-portal/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import api, { getApiErrorMessage } from "@/lib/api";
import type { StudentResultsStatusData } from "../api";
import {
  StudentResultView,
  type StudentAcademicSummary,
  type StudentResultGrade,
} from "./student-result-view";

interface StudentPreview {
  student: { name: string; nameAr?: string; code: string };
  status: StudentResultsStatusData;
  simulatedWindow: boolean;
  scoped?: boolean;
  grades: StudentResultGrade[];
  academic: StudentAcademicSummary;
}

type PreviewTerm = { academicYear: string; semester: Semester };
type PreviewRequest =
  | { mode: "published"; scope: PreviewTerm }
  | {
      mode: "candidate";
      scope: PreviewTerm & {
        examType: string;
        courseCode?: string;
        courseIds?: string[];
      };
      releaseDigests: Record<string, string>;
    };

export function StudentReleasePreviewDialog({
  locale,
  request,
  onClose,
}: {
  locale: "ar" | "en";
  request: PreviewRequest;
  onClose: () => void;
}) {
  const t = useTranslations("controlRelease.studentPreview");
  const published = request.mode === "published";
  const [studentCode, setStudentCode] = useState("");
  const [mobilePreview, setMobilePreview] = useState(false);
  const preview = useMutation({
    mutationFn: async (code: string) =>
      (
        await api.post<StudentPreview>(
          published
            ? "/admin/grades/published/student-preview"
            : "/admin/grades/release-preview/student",
          published
            ? { ...request.scope, studentCode: code }
            : {
                ...request.scope,
                studentCode: code,
                releaseDigests: request.releaseDigests,
              },
        )
      ).data,
  });
  const data = preview.data;
  const name =
    data &&
    ((locale === "ar" ? data.student.nameAr : undefined) || data.student.name);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        flush
        dir={locale === "ar" ? "rtl" : "ltr"}
        className="max-w-5xl"
      >
        <DialogHeader>
          <DialogTitle>{t(published ? "publishedTitle" : "title")}</DialogTitle>
          <DialogDescription>
            {t(published ? "publishedDescription" : "description")}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="min-w-0 px-3 sm:px-6">
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (studentCode.trim() && !preview.isPending)
                preview.mutate(studentCode.trim());
            }}
          >
            <div className="min-w-0 flex-1 space-y-1.5">
              <Label htmlFor="student-release-preview-code">
                {t("studentCode")}
              </Label>
              <Input
                id="student-release-preview-code"
                value={studentCode}
                dir="ltr"
                maxLength={64}
                className="text-left"
                onChange={(event) => {
                  setStudentCode(event.target.value);
                  preview.reset();
                }}
              />
            </div>
            <Button
              type="submit"
              disabled={!studentCode.trim() || preview.isPending}
            >
              {t("show")}
            </Button>
          </form>
          {preview.isPending && (
            <p
              role="status"
              className="flex min-h-24 items-center justify-center gap-2 text-sm text-muted-foreground"
            >
              <Loader2
                aria-hidden="true"
                className="size-4 shrink-0 text-primary motion-safe:animate-spin"
              />
              {t("loading")}
            </p>
          )}
          {preview.isError && (
            <p role="alert" className="text-sm text-destructive">
              {getApiErrorMessage(preview.error, t("error"))}
            </p>
          )}
          {data && (
            <div className="space-y-4">
              <p className="text-sm font-semibold">
                {name} · <bdi>{data.student.code}</bdi>
              </p>
              {data.simulatedWindow && (
                <p role="note" className="text-sm text-muted-foreground">
                  {t("simulatedWindow")}
                </p>
              )}
              {data.scoped && (
                <p role="note" className="text-sm text-muted-foreground">
                  {t("scoped", { year: request.scope.academicYear })}
                </p>
              )}
              <div
                role="group"
                aria-label={t("layout")}
                className="flex flex-wrap gap-1.5"
              >
                <Button
                  type="button"
                  size="sm"
                  variant={mobilePreview ? "outline" : "default"}
                  aria-pressed={!mobilePreview}
                  onClick={() => setMobilePreview(false)}
                >
                  <Monitor aria-hidden="true" className="size-4" />
                  {t("currentLayout")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={mobilePreview ? "default" : "outline"}
                  aria-pressed={mobilePreview}
                  onClick={() => setMobilePreview(true)}
                >
                  <Smartphone aria-hidden="true" className="size-4" />
                  {t("mobileLayout")}
                </Button>
              </div>
              <div
                className={
                  mobilePreview
                    ? "mx-auto w-full max-w-[390px] min-w-0"
                    : "min-w-0"
                }
              >
                <StudentResultView
                  key={data.student.code}
                  preview
                  showAcademicSummary={!data.scoped}
                  locale={locale}
                  results={data.grades}
                  academic={data.academic}
                  statusData={data.status}
                  studentName={name}
                  studentCode={data.student.code}
                />
              </div>
            </div>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
