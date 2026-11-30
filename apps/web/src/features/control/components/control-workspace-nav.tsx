"use client";

import Link from "next/link";
import * as Menu from "@radix-ui/react-dropdown-menu";
import {
  Bell,
  CheckCircle2,
  ChevronDown,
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
        aria-label={isAr ? "أقسام الكنترول" : "Control sections"}
        className="flex flex-wrap items-center gap-2 border-b pb-3"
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
        {(onBulkLock || onBulkApprove) && (
          <Menu.Root dir={isAr ? "rtl" : "ltr"}>
            <Menu.Trigger asChild>
              <Button variant="outline">
                {isAr ? "أدوات الكنترول" : "Control Tools"}
                <ChevronDown aria-hidden="true" />
              </Button>
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content
                align="start"
                sideOffset={6}
                className="z-50 min-w-56 rounded-xl border bg-popover p-1.5 shadow-lg"
              >
                {onBulkLock && (
                  <Menu.Item
                    className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm outline-none data-[highlighted]:bg-primary/10 data-[highlighted]:text-primary"
                    onSelect={onBulkLock}
                  >
                    <Lock className="size-4" aria-hidden="true" />
                    {isAr
                      ? "إدارة قفل الكنترول الجماعي"
                      : "Bulk Lock / Unlock Control"}
                  </Menu.Item>
                )}
                {onBulkApprove && (
                  <Menu.Item
                    className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm outline-none data-[highlighted]:bg-primary/10 data-[highlighted]:text-primary"
                    onSelect={onBulkApprove}
                  >
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                    {isAr ? "اعتماد الكشوف جماعيًا" : "Bulk sheet approval"}
                  </Menu.Item>
                )}
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
        )}
      </nav>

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
