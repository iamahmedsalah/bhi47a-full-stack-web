import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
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
  grades: StudentResultGrade[];
  academic: StudentAcademicSummary;
}

export function StudentReleasePreviewDialog({
  locale,
  scope,
  releaseDigests,
  onClose,
}: {
  locale: "ar" | "en";
  scope: {
    academicYear: string;
    semester: Semester;
    examType: string;
    courseCode?: string;
    courseIds?: string[];
  };
  releaseDigests: Record<string, string>;
  onClose: () => void;
}) {
  const t = useTranslations("controlRelease.studentPreview");
  const [studentCode, setStudentCode] = useState("");
  const preview = useMutation({
    mutationFn: async (code: string) =>
      (
        await api.post<StudentPreview>(
          "/admin/grades/release-preview/student",
          { ...scope, studentCode: code, releaseDigests },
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
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <DialogBody>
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
          {preview.isPending && <p role="status">{t("loading")}</p>}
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
              <StudentResultView
                key={data.student.code}
                preview
                locale={locale}
                results={data.grades}
                academic={data.academic}
                statusData={data.status}
                studentName={name}
                studentCode={data.student.code}
              />
            </div>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
