"use client";

import Link from "next/link";
import { AdminActionGroup } from "@/components/admin/action-group";
import {
  Bell,
  CheckCircle2,
  ChevronRight,
  FileCheck2,
  FileSpreadsheet,
  Lock,
} from "lucide-react";
import { Button } from "@/components/ui/button";

interface ControlWorkspaceNavProps {
  locale: string;
  section: "sheets" | "petitions";
  sheetsHref?: string;
  petitionsHref?: string;
  petitionCount?: number;
  petitionLabel?: string;
  onBulkLock?: () => void;
  onBulkApprove?: () => void;
}

export function ControlWorkspaceNav({
  locale,
  section,
  sheetsHref,
  petitionsHref,
  petitionCount = 0,
  petitionLabel,
  onBulkLock,
  onBulkApprove,
}: ControlWorkspaceNavProps) {
  const isAr = locale === "ar";
  const sheetsLabel = isAr ? "كشوف الكنترول" : "Control Sheets";
  const petitionsLabel = isAr ? "طلبات التماس الدرجات" : "Grade Petitions";

  return (
    <div className="space-y-3">
      <nav
        data-admin-tab-strip=""
        aria-label={isAr ? "أقسام الكنترول" : "Control sections"}
      >
        {sheetsHref && (
          <Button
            asChild
            variant={section === "sheets" ? "secondary" : "outline"}
          >
            <Link
              href={sheetsHref}
              aria-current={section === "sheets" ? "page" : undefined}
            >
              <FileSpreadsheet aria-hidden="true" />
              {sheetsLabel}
            </Link>
          </Button>
        )}
        {petitionsHref && (
          <Button
            asChild
            variant={section === "petitions" ? "secondary" : "outline"}
          >
            <Link
              href={petitionsHref}
              aria-current={
                section === "petitions"
                  ? petitionLabel
                    ? "location"
                    : "page"
                  : undefined
              }
            >
              <FileCheck2 aria-hidden="true" />
              {petitionsLabel}
              {petitionCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-squircle bg-primary/15 px-1.5 py-0.5 text-xs text-primary">
                  <Bell className="size-3!" aria-hidden="true" />
                  {petitionCount}
                </span>
              )}
            </Link>
          </Button>
        )}
      </nav>
      <AdminActionGroup rtl={isAr} actions={[
        onBulkLock && {
          id: "bulk-lock",
          label: isAr ? "إدارة قفل الكنترول الجماعي" : "Bulk Lock / Unlock Control",
          icon: <Lock />,
          size: "default",
          onSelect: onBulkLock,
        },
        onBulkApprove && {
          id: "bulk-approve",
          label: isAr ? "اعتماد الكشوف جماعيًا" : "Bulk sheet approval",
          icon: <CheckCircle2 />,
          size: "default",
          onSelect: onBulkApprove,
        },
      ]} />

      {petitionLabel && petitionsHref && (
        <nav aria-label={isAr ? "مسار التنقّل" : "Breadcrumb"}>
          <ol className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {sheetsHref && (
              <li className="flex items-center gap-2">
                <Link
                  href={sheetsHref}
                  className="hover:text-foreground hover:underline"
                >
                  {sheetsLabel}
                </Link>
                <ChevronRight
                  className="size-3.5 rtl:rotate-180"
                  aria-hidden="true"
                />
              </li>
            )}
            <li className="flex items-center gap-2">
              <Link
                href={petitionsHref}
                className="hover:text-foreground hover:underline"
              >
                {petitionsLabel}
              </Link>
              <ChevronRight
                className="size-3.5 rtl:rotate-180"
                aria-hidden="true"
              />
            </li>
            <li
              aria-current="page"
              className="min-w-0 break-words font-semibold text-foreground"
            >
              <bdi>{petitionLabel}</bdi>
            </li>
          </ol>
        </nav>
      )}
    </div>
  );
}
