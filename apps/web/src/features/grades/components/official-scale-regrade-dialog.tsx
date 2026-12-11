"use client";

import { useState } from "react";
import { Calculator, Loader2 } from "lucide-react";
import { toast } from "sonner";
import api, { getApiErrorMessage } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";

type Summary = {
  digest: string;
  controlChanges: number;
  historicalChanges: number;
  affectedStudents: number;
  issueCount: number;
  issues: Array<{
    source: "control" | "historical";
    course: string;
    student: string;
    reason: "unverified_total" | "control_scope";
  }>;
};
type Job = { id: string; done: number; stale: number; total: number; complete: boolean };
const route = "/admin/grades/official-scale";
const requestOptions = { timeout: 120_000 };

export function OfficialScaleRegradeDialog({ isAr, onClose, onCompleted }: {
  isAr: boolean;
  onClose: () => void;
  onCompleted: () => void;
}) {
  const [year, setYear] = useState("");
  const [semester, setSemester] = useState("first");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const tr = (ar: string, en: string) => isAr ? ar : en;
  const scope = { academicYear: year.trim(), semester };

  function reset() {
    setJob(null);
    setSummary(null);
    setPage(1);
  }

  async function preview(nextPage = 1) {
    const response = await api.post<Summary>(`${route}/preview?page=${nextPage}`, scope, requestOptions);
    setSummary(response.data);
    setPage(nextPage);
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function review() {
    const response = await api.post<Job | null>(`${route}/status`, scope);
    setJob(response.data);
    if (!response.data || response.data.complete) await preview();
    else setSummary(null);
  }

  async function apply() {
    let current = job?.complete === false ? job : null;
    if (!current && summary) {
      const response = await api.post<Job>(`${route}/start`, { ...scope, digest: summary.digest }, requestOptions);
      current = response.data;
      setJob(current);
    }
    while (current && !current.complete) {
      const response = await api.post<Job>(`${route}/${current.id}/process`, undefined, requestOptions);
      current = response.data;
      setJob(current);
    }
    if (current) {
      setSummary(null);
      onCompleted();
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent dir={isAr ? "rtl" : "ltr"} className="max-w-[min(94vw,38rem)]" >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Calculator className="size-5 text-primary" aria-hidden="true" />
            {tr("إعادة حساب التقديرات الرسمية", "Recalculate official grades")}
          </DialogTitle>
          <DialogDescription>
            {tr("يُعاد تحديد التقدير والنقاط من الإجمالي المحفوظ من 100 لنتائج الكنترول وExcel المنشورة.", "Recalculate letters and points from saved totals out of 100 for published Control and Excel results.")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span>{tr("العام الدراسي", "Academic year")}</span>
            <Input dir="ltr" placeholder="2025-2026" disabled={busy} value={year} onChange={({ target }) => { setYear(target.value); reset(); }} />
          </label>
          <div className="space-y-1 text-sm">
            <span>{tr("الفصل الدراسي", "Semester")}</span>
            <Select value={semester} disabled={busy} onValueChange={(value) => { setSemester(value); reset(); }}>
              <SelectTrigger aria-label={tr("الفصل الدراسي", "Semester")}><SelectValue /></SelectTrigger>
              <SelectContent dir={isAr ? "rtl" : "ltr"}>
                <SelectItem value="first">{tr("الأول", "First")}</SelectItem>
                <SelectItem value="second">{tr("الثاني", "Second")}</SelectItem>
                <SelectItem value="summer">{tr("الصيفي", "Summer")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        {summary && (
          <section className="space-y-3 rounded-xl border p-3 text-sm">
            <div>{tr("تغييرات الكنترول", "Control changes")} · {summary.controlChanges}</div>
            <div>{tr("تغييرات Excel التاريخي", "Historical Excel changes")} · {summary.historicalChanges}</div>
            <div>{tr("طلاب هيتراجع معدلهم", "Students whose GPA will be checked")} · {summary.affectedStudents}</div>
            <div>{tr("حالات تحتاج مراجعة", "Attempts that need review")} · {summary.issueCount}</div>
            {summary.issues.length > 0 && (
              <>
                <ul className="max-h-40 space-y-1 overflow-y-auto">
                  {summary.issues.map((issue, index) => (
                    <li key={index}>
                      <bdi>{issue.student}</bdi> · <bdi>{issue.course}</bdi> ·{" "}
                      {issue.source === "control" ? tr("الكنترول", "Control") : "Excel"}{" · "}
                      {issue.reason === "control_scope"
                        ? tr("للمقرر نتيجة كنترول منشورة", "The course has a published Control result")
                        : tr("الإجمالي من 100 يحتاج مراجعة", "The total out of 100 needs verification")}
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={busy || page <= 1} onClick={() => void run(() => preview(page - 1))}>{tr("السابق", "Previous")}</Button>
                  <Button size="sm" variant="outline" disabled={busy || page * 25 >= summary.issueCount} onClick={() => void run(() => preview(page + 1))}>{tr("التالي", "Next")}</Button>
                </div>
              </>
            )}
          </section>
        )}
        {job && (
          <p role="status" className="rounded-xl border p-3 text-sm">
            {tr("الدفعات المكتملة", "Completed batches")} <bdi>{job.done} / {job.total}</bdi>
            {job.stale > 0 && ` · ${tr("دفعات تغيّرت وتحتاج معاينة جديدة", "Batches changed and need a new preview")} ${job.stale}`}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>{tr("إغلاق", "Close")}</Button>
          <Button variant="outline" disabled={busy || !/^\d{4}-\d{4}$/.test(scope.academicYear)} onClick={() => void run(review)}>
            {tr("معاينة الفصل", "Preview semester")}
          </Button>
          {(job?.complete === false || (summary && summary.affectedStudents > 0)) && (
            <Button disabled={busy} onClick={() => void run(apply)}>
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              {job?.complete === false ? tr("استئناف الدفعات", "Resume batches") : tr("اعتماد إعادة الحساب", "Approve recalculation")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
