"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import type { ControlComponentKey } from "@student-portal/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getApiErrorMessage } from "@/lib/api";
import { controlKeys, getControlSheet, reviewControlSheet } from "../api";
import type { ControlCourseSummary } from "../types";
import { useTranslations } from "next-intl";

export type BulkSubmitAction = "SUBMIT" | "SUBMIT_APPROVAL";

export function ControlBulkSubmitDialog({
  locale,
  action,
  component,
  courses,
  onClose,
}: {
  locale: string;
  action: BulkSubmitAction;
  component: ControlComponentKey;
  courses: ControlCourseSummary[];
  onClose: () => void;
}) {
  const t = useTranslations("control");
  const ar = locale === "ar";
  const queryClient = useQueryClient();
  const [allowMissing, setAllowMissing] = useState(false);
  const [sending, setSending] = useState(false);
  const running = useRef(false);
  const [results, setResults] = useState<{ code: string; issue?: string }[]>(
    [],
  );
  const skipped: string[] = [];
  const eligible = courses.flatMap((course) => {
    const sheet = course.components.find((entry) => entry.key === component);
    const state = sheet?.workflowState ?? "DRAFT";
    if (
      !sheet?.sheetId ||
      sheet.locked ||
      !(action === "SUBMIT"
        ? state === "DRAFT" || state === "RETURNED"
        : state === "IN_REVIEW")
    ) {
      skipped.push(course.code);
      return [];
    }
    return [{ code: course.code, id: sheet.sheetId, state }];
  });
  const finished = results.length > 0 && !sending;

  async function send() {
    if (running.current || finished || !eligible.length) return;
    running.current = true;
    setSending(true);
    try {
      for (const target of eligible) {
        try {
          const detail = await getControlSheet(target.id);
          if (
            detail.sheet.locked ||
            (detail.sheet.workflowState ?? "DRAFT") !== target.state
          ) {
            throw new Error(t("bulkSubmitChanged"));
          }
          if (
            !(action === "SUBMIT"
              ? detail.capabilities.canSubmit
              : detail.capabilities.canSubmitApproval)
          ) {
            throw new Error(t("bulkSubmitPermission"));
          }
          await reviewControlSheet(target.id, {
            action,
            expectedRevision: detail.sheet.revision,
            allowMissing,
          });
          setResults((current) => [...current, { code: target.code }]);
        } catch (error) {
          const issue = getApiErrorMessage(error);
          setResults((current) => [...current, { code: target.code, issue }]);
        }
      }
    } finally {
      try {
        await queryClient.invalidateQueries({ queryKey: controlKeys.all });
      } finally {
        running.current = false;
        setSending(false);
      }
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !running.current && onClose()}
    >
      <DialogContent dir={ar ? "rtl" : "ltr"} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(action)}</DialogTitle>
          <DialogDescription>
            {t("bulkSubmitScope", {
              component: t(component),
              count: eligible.length,
            })}
          </DialogDescription>
        </DialogHeader>
        {skipped.length > 0 && (
          <p className="rounded-xl bg-muted p-3 text-sm">
            {t("bulkSubmitSkipped", { count: skipped.length })}{" "}
            <bdi>{skipped.join(", ")}</bdi>
          </p>
        )}
        {eligible.length > 0 && !finished && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={allowMissing}
              disabled={sending}
              onCheckedChange={(checked) => setAllowMissing(checked === true)}
            />
            {t("bulkSubmitAllowMissing")}
          </label>
        )}
        {(sending || finished) && (
          <div className="space-y-2 text-sm">
            <p role="status">
              {t("bulkSubmitProgress", {
                sent: results.filter((result) => !result.issue).length,
                failed: results.filter((result) => result.issue).length,
                total: eligible.length,
              })}
            </p>
            <ul className="max-h-52 space-y-1 overflow-y-auto">
              {results
                .filter((result) => result.issue)
                .map(({ code, issue }) => (
                  <li key={code} className="text-destructive">
                    <bdi>{code}</bdi> · {issue}
                  </li>
                ))}
            </ul>
          </div>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={sending}
            onClick={onClose}
          >
            {finished ? t("bulkSubmitClose") : t("cancel")}
          </Button>
          {!finished && (
            <Button
              type="button"
              disabled={sending || !eligible.length}
              onClick={() => void send()}
            >
              {sending && (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              )}
              {t("confirm")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
