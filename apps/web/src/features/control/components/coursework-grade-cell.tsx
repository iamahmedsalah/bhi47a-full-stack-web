"use client";

import { useEffect, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  ArrowLeft,
  ArrowRight,
  Calculator,
  Layers3,
  LifeBuoy,
  TrendingUp,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { CourseworkRun } from "../types";

export function CourseworkGradeCell({
  row,
  rtl,
}: {
  row: CourseworkRun["rows"][number];
  rtl: boolean;
}) {
  const t = useTranslations("control.courseworkAutomation");
  const format = useFormatter();
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timeout.current), []);

  const calculation = row.calculation;
  const number = (value?: number | null) =>
    value == null ? "—" : format.number(value, { maximumFractionDigits: 4 });
  if (!calculation)
    return <bdi className="tabular-nums">{number(row.previous)}</bdi>;

  const open = hovered || pinned;
  const explanation = calculation.explanation;
  const Arrow = rtl ? ArrowLeft : ArrowRight;
  const show = () => {
    clearTimeout(timeout.current);
    setHovered(true);
  };
  const leave = () => {
    clearTimeout(timeout.current);
    timeout.current = setTimeout(() => setHovered(false), 140);
  };
  const close = () => {
    clearTimeout(timeout.current);
    setPinned(false);
    setHovered(false);
  };
  const reason = (kind: "boost" | "upgrade") => {
    const adjustment = explanation?.[kind];
    if (!adjustment) return;
    const key =
      adjustment.reason === "applied" ? `${kind}_applied` : adjustment.reason;
    return t(`adjustmentReasons.${key}`, {
      required: number(adjustment.required),
      threshold:
        adjustment.threshold == null
          ? "—"
          : format.number(adjustment.threshold / 100, {
              style: "percent",
              maximumFractionDigits: 2,
            }),
      targetGrade: adjustment.targetGrade
        ? `\u2066${adjustment.targetGrade}\u2069`
        : "—",
      maximum: number(explanation?.courseworkMaximum),
      step: number(explanation?.markStep),
    });
  };
  const lines = [
    {
      label: t("base"),
      value: number(calculation.base),
      icon: Layers3,
      text: explanation && t(`baseSources.${explanation.baseSource}`),
    },
    {
      label: t("boost"),
      value: format.number(calculation.passingBoost, {
        signDisplay: "exceptZero",
      }),
      icon: LifeBuoy,
      text: reason("boost"),
    },
    {
      label: t("upgrade"),
      value: format.number(calculation.upgrade, { signDisplay: "exceptZero" }),
      icon: TrendingUp,
      text: reason("upgrade"),
    },
  ];

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <div className="flex items-center gap-2 whitespace-nowrap tabular-nums">
        <bdi aria-label={t("previous")} className="text-muted-foreground">
          {number(row.previous)}
        </bdi>
        <Arrow
          size={14}
          aria-hidden="true"
          className="shrink-0 text-muted-foreground"
        />
        <bdi aria-label={t("score")} className="font-bold text-primary">
          {number(calculation.score)}
        </bdi>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label={t("details")}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") show();
            }}
            onPointerLeave={leave}
            onFocus={(event) => {
              if (event.currentTarget.matches(":focus-visible")) show();
            }}
            onBlur={leave}
            onClick={(event) => {
              event.preventDefault();
              if (pinned) close();
              else setPinned(true);
            }}
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-squircle border border-primary/25 bg-primary/10 text-primary hover:border-primary/50 hover:bg-primary/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-expanded:bg-primary/20"
          >
            <Calculator className="size-4" aria-hidden="true" />
          </button>
        </Popover.Trigger>
      </div>
      <Popover.Portal>
        <Popover.Content
          dir={rtl ? "rtl" : "ltr"}
          aria-label={t("details")}
          side="top"
          sideOffset={8}
          collisionPadding={12}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onPointerEnter={show}
          onPointerLeave={leave}
          className="z-[70] max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-squircle border border-border bg-popover p-3 text-start text-popover-foreground shadow-xl [border-radius:var(--radius-squircle)]!"
        >
          <div className="flex items-center justify-between gap-3">
            <h4 className="text-sm font-semibold">{t("details")}</h4>
            <bdi className="text-sm font-bold text-primary">
              {number(calculation.score)}
            </bdi>
          </div>
          {explanation && calculation.total != null && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t("totalBeforeAdjustments", {
                total: number(explanation.initialTotal),
                maximum: number(explanation.totalMaximum),
              })}
            </p>
          )}
          {!explanation && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t("explanationUnavailable")}
            </p>
          )}
          <dl className="mt-2 divide-y divide-border">
            {lines.map(({ label, value, icon: Icon, text }) => (
              <div
                key={label}
                className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-start gap-x-2 py-2 last:pb-0"
              >
                <span className="row-span-2 grid size-7 place-items-center rounded-squircle bg-primary/10 text-primary">
                  <Icon className="size-3.5" aria-hidden="true" />
                </span>
                <dt className="text-xs font-semibold">{label}</dt>
                <dd className="text-xs font-bold tabular-nums">
                  <bdi>{value}</bdi>
                </dd>
                {text && (
                  <dd className="col-span-2 mt-0.5 text-xs leading-relaxed text-muted-foreground">
                    {text}
                  </dd>
                )}
              </div>
            ))}
          </dl>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
