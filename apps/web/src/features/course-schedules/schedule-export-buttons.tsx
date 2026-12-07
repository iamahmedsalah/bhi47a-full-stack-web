"use client";

import { Download, FileDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ScheduleExportFormat } from "./export-schedule-image";

interface ScheduleExportOptions {
  locale: string;
  busyFormat: ScheduleExportFormat | null;
  disabled: boolean;
  onExport: (format: ScheduleExportFormat) => void;
}

export function scheduleExportActions({ locale, busyFormat, disabled, onExport }: ScheduleExportOptions) {
  const ar = locale === "ar";
  return (["png", "pdf"] as const).map((format) => {
    const busy = busyFormat === format;
    const Icon = busy ? Loader2 : format === "png" ? Download : FileDown;
    const label = busy
      ? (ar ? "جارٍ تجهيز الملف…" : "Preparing file…")
      : format === "png"
        ? (ar ? "تحميل كصورة" : "Download as Image")
        : (ar ? "تحميل PDF بالعرض" : "Download landscape PDF");

    return {
      id: format,
      label,
      icon: <Icon className={busy ? "animate-spin" : undefined} aria-hidden="true" />,
      variant: "outline" as const,
      size: "default" as const,
      busy,
      disabled: disabled || busyFormat !== null,
      onSelect: () => onExport(format),
      className: "h-auto min-h-11 whitespace-normal rounded-squircle border-primary/30 bg-primary/10 px-3 py-2.5 text-xs font-semibold text-primary hover:bg-primary/20",
    };
  });
}

export function ScheduleExportButtons(options: ScheduleExportOptions) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {scheduleExportActions(options).map(({ id, disabled, onSelect, busy, variant, size, className, icon, label }) => (
        <Button key={id} type="button" {...{ disabled, variant, size, className }} aria-busy={busy} onClick={onSelect}>
          {icon}
          <span>{label}</span>
        </Button>
      ))}
    </div>
  );
}
