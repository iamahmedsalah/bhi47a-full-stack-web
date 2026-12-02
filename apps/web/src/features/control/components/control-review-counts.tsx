import { useTranslations } from "next-intl";
import type { ControlReviewSummary } from "../types";

export function ControlReviewCounts({
  summary,
}: {
  summary?: Partial<ControlReviewSummary>;
}) {
  const t = useTranslations("control");
  if (!summary) return null;

  const counts = [
    ["reviewCountMissing", summary.missingCount],
    ["reviewCountDeferred", summary.deferredCount],
    ["reviewCountExcluded", summary.excludedCount],
    ["reviewCountInvalid", summary.invalidCount],
  ] as const;
  if (!counts.some(([, count]) => count)) return null;

  return (
    <div className="flex flex-wrap gap-1.5 text-xs">
      {counts.map(([label, count]) =>
        count ? (
          <span
            key={label}
            className="rounded-md border border-border/70 bg-muted/40 px-2 py-0.5 text-foreground"
          >
            {t(label, { count })}
          </span>
        ) : null,
      )}
    </div>
  );
}
