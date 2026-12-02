"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  CircleAlert,
  CircleCheck,
  Clock3,
  ListChecks,
  Loader2,
  RotateCcw,
  Send,
  SkipForward,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { ControlComponentKey } from "@student-portal/shared";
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
import { getApiErrorDetails, getApiErrorMessage } from "@/lib/api";
import { controlKeys, getControlSheet, reviewControlSheet } from "../api";
import {
  getBulkSubmitTarget,
  type BulkSubmitAction,
} from "../bulk-submit-eligibility";
import type { ControlCourseSummary, ControlReviewSummary } from "../types";
import { ControlReviewCounts } from "./control-review-counts";

const outcomeStyles = {
  queued: { icon: Clock3, color: "text-muted-foreground" },
  sending: { icon: Loader2, color: "text-primary" },
  sent: { icon: CircleCheck, color: "text-emerald-600 dark:text-emerald-300" },
  skipped: { icon: SkipForward, color: "text-muted-foreground" },
  failed: { icon: CircleAlert, color: "text-destructive" },
} as const;

type Outcome = {
  status: keyof typeof outcomeStyles;
  message?: string;
  summary?: Partial<ControlReviewSummary>;
};

function readReviewSummary(
  details?: Record<string, unknown>,
): Partial<ControlReviewSummary> | undefined {
  if (!details) return undefined;
  const { missingCount, deferredCount, excludedCount, invalidCount } = details;
  return {
    missingCount: typeof missingCount === "number" ? missingCount : undefined,
    deferredCount:
      typeof deferredCount === "number" ? deferredCount : undefined,
    excludedCount:
      typeof excludedCount === "number" ? excludedCount : undefined,
    invalidCount: typeof invalidCount === "number" ? invalidCount : undefined,
  };
}

function skipReason(
  course: ControlCourseSummary,
  component: ControlComponentKey,
) {
  const sheet = course.components.find((entry) => entry.key === component);
  if (!sheet?.sheetId) return "bulkSubmitNoSheet";
  if (sheet.locked) return "bulkSubmitLocked";
  if (sheet.workflowState === "APPROVED") return "bulkSubmitAlreadyApproved";
  return "bulkSubmitWrongStage";
}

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
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const rows = courses.map((course) => ({
    course,
    target: getBulkSubmitTarget(course, component, action),
    outcome: outcomes[course.courseId],
  }));
  const eligible = rows.filter((row) => row.target);
  const finished = !sending && Object.keys(outcomes).length > 0;
  const pending = eligible.filter(({ outcome }) =>
    finished ? outcome?.status === "failed" : !outcome,
  );
  const nextState = action === "SUBMIT" ? "IN_REVIEW" : "PENDING_APPROVAL";
  const successStates =
    action === "SUBMIT"
      ? ["IN_REVIEW", "PENDING_APPROVAL", "APPROVED"]
      : ["PENDING_APPROVAL", "APPROVED"];
  const sent = rows.filter(({ outcome }) => outcome?.status === "sent").length;
  const failed = rows.filter(
    ({ outcome }) => outcome?.status === "failed",
  ).length;
  const skipped = rows.filter(
    ({ target, outcome }) => !target || outcome?.status === "skipped",
  ).length;
  const primaryLabel =
    action === "SUBMIT" ? "bulkSendForReview" : "bulkSendForApproval";

  function record(id: string, outcome: Outcome) {
    setOutcomes((current) => ({ ...current, [id]: outcome }));
  }

  async function send() {
    if (running.current || !pending.length) return;
    running.current = true;
    setSending(true);
    try {
      for (const { course, target } of pending) {
        if (!target) continue;
        const id = course.courseId;
        record(id, { status: "sending" });
        let requested = false;
        try {
          const detail = await getControlSheet(target.id);
          const state = detail.sheet.workflowState ?? "DRAFT";
          if (state !== target.state || detail.sheet.locked) {
            record(id, {
              status: "skipped",
              message: t(
                successStates.includes(state)
                  ? "bulkSubmitAlreadyMoved"
                  : detail.sheet.locked
                    ? "bulkSubmitLocked"
                    : "bulkSubmitChanged",
              ),
            });
            continue;
          }
          if (
            !(action === "SUBMIT"
              ? detail.capabilities.canSubmit
              : detail.capabilities.canSubmitApproval)
          ) {
            record(id, {
              status: "failed",
              message: t("bulkSubmitPermission"),
            });
            continue;
          }
          requested = true;
          const updated = await reviewControlSheet(target.id, {
            action,
            expectedRevision: detail.sheet.revision,
            allowMissing,
          });
          record(id, { status: "sent", summary: updated.reviewSummary });
        } catch (error) {
          const { code, statusCode, details } = getApiErrorDetails(error);
          const summary = readReviewSummary(details);
          if (
            requested &&
            (!statusCode || statusCode === 409 || statusCode >= 500)
          ) {
            const latest = await getControlSheet(target.id).catch(() => null);
            const state = latest?.sheet.workflowState ?? "";
            if (successStates.includes(state)) {
              record(id, {
                status: "skipped",
                message: t(
                  state === nextState
                    ? "bulkSubmitAlreadyMoved"
                    : "bulkSubmitStageAdvanced",
                ),
              });
              continue;
            }
          }
          const localized =
            code === "RESULT_INCOMPLETE" &&
            summary?.missingCount &&
            !summary.invalidCount
              ? t("bulkSubmitNeedsConsent")
              : getApiErrorMessage(error, t("bulkSubmitFailed"));
          record(id, { status: "failed", message: localized, summary });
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
      <DialogContent flush dir={ar ? "rtl" : "ltr"} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Send
              aria-hidden="true"
              className="size-4 text-primary rtl:-scale-x-100"
            />
            {t(action)}
          </DialogTitle>
          <DialogDescription>
            {t("bulkSubmitScope", {
              component: t(component),
              count: eligible.length,
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {eligible.length > 0 && (!finished || failed > 0) && (
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/20 p-3 has-[:disabled]:cursor-default">
              <Checkbox
                className="mt-0.5"
                checked={allowMissing}
                disabled={sending}
                onCheckedChange={(checked) => setAllowMissing(checked === true)}
              />
              <span className="space-y-1 text-sm">
                <span className="block font-medium">
                  {t("bulkSubmitAllowMissing")}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {t("bulkMissingHint")}
                </span>
              </span>
            </label>
          )}
          <div className="overflow-hidden rounded-xl border border-border bg-muted/20">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <ListChecks
                  aria-hidden="true"
                  className="size-4 text-primary"
                />
                {t("bulkSubmitJournal")}
              </span>
              <span role="status" className="text-muted-foreground">
                {t("bulkSubmitTally", { sent, failed, skipped })}
              </span>
            </div>
            <ul className="max-h-64 divide-y overflow-y-auto">
              {rows.map(({ course, target, outcome }) => {
                const status =
                  outcome?.status ?? (target ? "queued" : "skipped");
                const { icon: Icon, color } = outcomeStyles[status];
                const message =
                  outcome?.message ??
                  (!target ? t(skipReason(course, component)) : undefined);
                return (
                  <li
                    key={course.courseId}
                    className="flex items-start gap-2.5 px-3 py-2.5 text-sm"
                  >
                    <Icon
                      aria-hidden="true"
                      className={`mt-0.5 size-4 shrink-0 ${color} ${status === "sending" ? "motion-safe:animate-spin" : ""}`}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                        <p className="min-w-0 wrap-anywhere font-medium">
                          <bdi className="me-2 font-mono text-xs text-muted-foreground">
                            {course.code}
                          </bdi>
                          {(ar ? course.nameAr : course.nameEn) || course.name}
                        </p>
                        <span className={`shrink-0 text-xs ${color}`}>
                          {t(`bulkSendState.${status}`)}
                        </span>
                      </div>
                      {message && (
                        <p className="wrap-anywhere text-xs text-muted-foreground">
                          {message}
                        </p>
                      )}
                      <ControlReviewCounts summary={outcome?.summary} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={sending}
            onClick={onClose}
          >
            {finished ? t("bulkSubmitClose") : t("cancel")}
          </Button>
          {(!finished || failed > 0) && (
            <Button
              type="button"
              className="rounded-squircle"
              disabled={sending || !pending.length}
              onClick={() => void send()}
            >
              {sending ? (
                <Loader2
                  aria-hidden="true"
                  className="size-4 motion-safe:animate-spin"
                />
              ) : finished ? (
                <RotateCcw aria-hidden="true" className="size-4" />
              ) : (
                <Send aria-hidden="true" className="size-4 rtl:-scale-x-100" />
              )}
              {sending
                ? t("bulkSendState.sending")
                : finished
                  ? t("bulkSubmitRetry", { count: failed })
                  : t(primaryLabel, { count: eligible.length })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
