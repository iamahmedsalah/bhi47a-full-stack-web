"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { AdminActionGroup } from "@/components/admin/action-group";
import { Button } from "@/components/ui/button";
import {
  attendanceApi,
  type AttendanceSessionQuery,
} from "../api/attendance-api";

export function AttendanceExportButton({
  isArabic,
  sessionId,
  filters = {},
  disabled,
  pageAction = false,
}: {
  isArabic: boolean;
  sessionId?: string;
  filters?: AttendanceSessionQuery;
  disabled?: boolean;
  pageAction?: boolean;
}) {
  const [downloading, setDownloading] = useState(false);
  const download = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const blob = await attendanceApi.exportAttendance(
        { ...filters, lang: isArabic ? "ar" : "en" },
        sessionId,
      );
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `attendance-${sessionId || "filtered"}-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(
        isArabic ? "تم تنزيل تقرير الحضور." : "Attendance report downloaded.",
      );
    } catch {
      toast.error(
        isArabic
          ? "تعذر تنزيل التقرير. أعد المحاولة."
          : "Could not download the report. Please retry.",
      );
    } finally {
      setDownloading(false);
    }
  };
  const label = downloading
    ? (isArabic ? "جاري تجهيز التقرير…" : "Preparing report…")
    : (isArabic ? "تنزيل Excel" : "Download Excel");
  const title = isArabic
    ? "تنزيل كل السجلات المطابقة، وليس الصفحة الحالية فقط"
    : "Download all matching records, across every page";
  const icon = downloading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Download aria-hidden="true" />;

  if (pageAction) {
    return <AdminActionGroup rtl={isArabic} actions={[{
      id: "export",
      icon,
      label,
      title,
      busy: downloading,
      disabled: disabled || downloading,
      onSelect: download,
    }]} />;
  }
  return (
    <Button type="button" variant="outline" size="sm" disabled={disabled || downloading} onClick={download} title={title}>
      {icon}
      {label}
    </Button>
  );
}
