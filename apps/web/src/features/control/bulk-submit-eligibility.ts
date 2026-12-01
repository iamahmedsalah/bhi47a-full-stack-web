import type { ControlComponentKey } from "@student-portal/shared";
import type { ControlCourseSummary } from "./types";

export type BulkSubmitAction = "SUBMIT" | "SUBMIT_APPROVAL";

export function getBulkSubmitTarget(
  course: ControlCourseSummary,
  component: ControlComponentKey,
  action: BulkSubmitAction,
) {
  const sheet = course.components.find((entry) => entry.key === component);
  if (!sheet?.sheetId || sheet.locked) return null;

  const state = sheet.workflowState ?? "DRAFT";
  const eligible =
    action === "SUBMIT"
      ? state === "DRAFT" || state === "RETURNED"
      : state === "IN_REVIEW";

  return eligible ? { code: course.code, id: sheet.sheetId, state } : null;
}
