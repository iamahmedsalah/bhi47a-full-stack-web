import type { ControlSheet } from '../schemas/control-sheet.schema';

export function controlImportWorkflow(sheet: {
  locked?: boolean;
  workflowState?: string;
  approvedAt?: Date | null;
  submission?: { submittedAt: Date } | null;
  reviewSubmission?: { submittedAt: Date } | null;
  partialCycle?: ControlSheet['partialCycle'];
}) {
  const cycle = sheet.partialCycle;
  return JSON.stringify([
    !!sheet.locked,
    sheet.workflowState ?? 'DRAFT',
    sheet.approvedAt ?? null,
    sheet.submission?.submittedAt ?? null,
    sheet.reviewSubmission?.submittedAt ?? null,
    cycle?.cycleId ?? null,
    cycle?.phase ?? null,
    cycle?.submittedAt ?? null,
    cycle?.reviewSubmittedAt ?? null,
    cycle?.returnedAt ?? null,
  ]);
}
