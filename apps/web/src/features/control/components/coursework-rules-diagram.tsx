"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  BookOpenCheck,
  Calculator,
  ClipboardList,
  FileClock,
  Gauge,
  Layers3,
  LifeBuoy,
  LockKeyhole,
  RotateCcw,
  ShieldCheck,
  TrendingUp,
  Workflow,
} from "lucide-react";
import { HelpNote } from "@/components/ui/help-note";

const ruleIds = [
  "BR01",
  "BR02",
  "BR03",
  "BR04",
  "BR05",
  "BR06",
  "BR07",
  "BR08",
  "BR09",
  "BR10",
  "BR11",
] as const;
type RuleId = (typeof ruleIds)[number];
const ruleIcons = {
  BR01: Calculator,
  BR02: Gauge,
  BR03: LifeBuoy,
  BR04: TrendingUp,
  BR05: Layers3,
  BR06: ShieldCheck,
  BR07: LockKeyhole,
  BR08: RotateCcw,
  BR09: ClipboardList,
  BR10: FileClock,
  BR11: BookOpenCheck,
};
const svgNamespace = "http://www.w3.org/2000/svg";

const ruleCode = (id: RuleId) => `BR-${id.slice(2)}`;

function ruleAt(target: EventTarget | null) {
  if (!(target instanceof Element)) return undefined;
  return findRule(
    target
      .closest("[data-coursework-rule]")
      ?.getAttribute("data-coursework-rule"),
  );
}

function findRule(key: string | null | undefined) {
  return ruleIds.find((id) => id === key);
}

function roundRuleNode(node: SVGGElement, radius: number) {
  const rect = node.querySelector("rect");
  if (!rect) return;
  const x = rect.x.baseVal.value;
  const y = rect.y.baseVal.value;
  const width = rect.width.baseVal.value;
  const height = rect.height.baseVal.value;
  if (!width || !height) return;
  const r = Math.min(radius * 1.25, width / 2, height / 2);
  const bend = r * 0.3;
  const right = x + width;
  const bottom = y + height;
  const shape = document.createElementNS(svgNamespace, "path");
  shape.setAttribute("class", "coursework-node-shape");
  const transform = rect.getAttribute("transform");
  if (transform) shape.setAttribute("transform", transform);
  shape.setAttribute(
    "d",
    [
      `M${x + r} ${y} H${right - r} C${right - bend} ${y} ${right} ${y + bend} ${right} ${y + r}`,
      `V${bottom - r} C${right} ${bottom - bend} ${right - bend} ${bottom} ${right - r} ${bottom}`,
      `H${x + r} C${x + bend} ${bottom} ${x} ${bottom - bend} ${x} ${bottom - r}`,
      `V${y + r} C${x} ${y + bend} ${x + bend} ${y} ${x + r} ${y} Z`,
    ].join(" "),
  );
  rect.replaceWith(shape);
}

function setChevronArrows(diagram: Element, id: string) {
  const defs = document.createElementNS(svgNamespace, "defs");
  const marker = document.createElementNS(svgNamespace, "marker");
  const arrow = document.createElementNS(svgNamespace, "path");
  for (const [key, value] of Object.entries({
    id,
    viewBox: "0 0 12 12",
    refX: "10",
    refY: "6",
    markerWidth: "8",
    markerHeight: "8",
    orient: "auto",
  }))
    marker.setAttribute(key, value);
  arrow.setAttribute("d", "m4 2 4 4-4 4");
  arrow.setAttribute("class", "coursework-chevron");
  marker.appendChild(arrow);
  defs.appendChild(marker);
  diagram.appendChild(defs);
  diagram
    .querySelectorAll<SVGPathElement>("path.flowchart-link")
    .forEach((link) => {
      link.setAttribute("marker-end", `url(#${id})`);
    });
}

interface CourseworkRulesProps {
  maximum: number;
  lowIc?: boolean;
  lowIcRange?: [number, number];
  midtermReviewBelow?: number;
  passPercentage?: number;
  finalMinimumPercentage?: number;
}

function RulesChart({
  maximum,
  lowIc,
  lowIcRange,
  midtermReviewBelow,
  passPercentage,
  finalMinimumPercentage,
}: CourseworkRulesProps) {
  const t = useTranslations("control.courseworkRules");
  const chart = useRef<HTMLDivElement>(null);
  const id = useId().replace(/[^a-z0-9]/gi, "");
  const detailsId = `coursework-rule-details-${id}`;
  const [status, setStatus] = useState<"loading" | "ready" | "fallback">(
    "loading",
  );
  const [hovered, setHovered] = useState<RuleId>();
  const [focused, setFocused] = useState<RuleId>();
  const [selected, setSelected] = useState<RuleId>("BR01");
  const active = hovered ?? focused ?? selected;
  const ActiveIcon = ruleIcons[active];

  const definition = [
    "flowchart TD",
    ...ruleIds.map(
      (key) =>
        `${key}[${JSON.stringify(`${ruleCode(key)} · ${t(`rules.${key}.label`)}`)}]`,
    ),
    "BR01 --> BR11 --> BR07",
    `BR07 -->|${JSON.stringify(t("regularPath"))}| BR03`,
    `BR07 -->|${JSON.stringify(t("icPath"))}| BR10`,
    "BR03 --> BR04 --> BR06",
    "BR06 --> BR02",
    "BR10 --> BR02",
    "BR02 --> BR05 --> BR08 --> BR09",
  ].join("\n");

  useEffect(() => {
    const container = chart.current;
    if (!container) return;
    let cancelled = false;

    async function draw() {
      const { default: mermaid } = await import("mermaid");
      await document.fonts.ready;
      if (cancelled || !container) return;
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        htmlLabels: false,
        suppressErrorRendering: true,
        theme: "base",
        themeVariables: { fontFamily: getComputedStyle(container).fontFamily },
        flowchart: { nodeSpacing: 18, rankSpacing: 21, padding: 10 },
        themeCSS: `
          .node :is(rect, .coursework-node-shape) { rx: var(--sq-radius, 12px); ry: var(--sq-radius, 12px); fill: var(--card) !important; stroke: var(--border) !important; filter: none !important; }
          .node[data-coursework-rule] { cursor: pointer; }
          .node[data-coursework-rule]:focus-visible { outline: none; }
          .node[data-current-rule] :is(rect, .coursework-node-shape), .node:focus-visible :is(rect, .coursework-node-shape) {
            fill: color-mix(in srgb, var(--primary) 12%, var(--card)) !important;
            stroke: var(--primary) !important;
            stroke-width: 2px;
          }
          text, .nodeLabel, .edgeLabel { fill: var(--foreground) !important; }
          .flowchart-link { stroke: var(--muted-foreground) !important; }
          .marker { fill: var(--muted-foreground) !important; stroke: var(--muted-foreground) !important; }
          .coursework-chevron { fill: none; stroke: var(--primary-light, var(--primary)); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
          .labelBkg, .edgeLabel rect { fill: var(--card) !important; opacity: 1 !important; }
        `,
      });
      const { svg } = await mermaid.render(
        `coursework-rules-${id}`,
        definition,
      );
      if (cancelled) return;

      const documentSvg = new DOMParser().parseFromString(
        svg,
        "image/svg+xml",
      ).documentElement;
      if (documentSvg.localName !== "svg")
        throw new Error("Invalid coursework diagram");
      const diagram = document.importNode(documentSvg, true);
      const radius =
        Number.parseFloat(
          getComputedStyle(container).getPropertyValue("--sq-radius"),
        ) || 12;
      const nodes = diagram.querySelectorAll<SVGGElement>("g.node");
      for (const node of nodes) {
        const key = findRule(
          node.getAttribute("data-id") ?? node.id.match(/\bBR\d{2}\b/)?.[0],
        );
        if (!key) continue;
        roundRuleNode(node, radius);
        node.setAttribute("data-coursework-rule", key);
        node.setAttribute("role", "button");
        node.setAttribute("tabindex", "0");
        node.setAttribute(
          "aria-label",
          `${ruleCode(key)} · ${t(`rules.${key}.label`)}`,
        );
        node.setAttribute("aria-controls", detailsId);
      }
      if (
        diagram.querySelectorAll("[data-coursework-rule]").length !==
        ruleIds.length
      )
        throw new Error("Incomplete coursework diagram");
      diagram.setAttribute("role", "group");
      diagram.setAttribute("aria-label", t("title"));
      setChevronArrows(diagram, `coursework-chevron-${id}`);
      container.replaceChildren(diagram);
      setStatus("ready");
    }

    void draw().catch(() => {
      if (!cancelled) setStatus("fallback");
    });
    return () => {
      cancelled = true;
      container.replaceChildren();
    };
  }, [definition, detailsId, id, t]);

  useEffect(() => {
    chart.current
      ?.querySelectorAll("[data-coursework-rule]")
      .forEach((node) => {
        const rule = node.getAttribute("data-coursework-rule");
        node.toggleAttribute("data-current-rule", rule === active);
        node.setAttribute("aria-pressed", String(rule === selected));
      });
  }, [active, selected, status]);

  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div
        id={detailsId}
        aria-live="polite"
        className="h-40 overflow-y-auto rounded-squircle border border-border/70 bg-card/90 p-3 text-sm leading-relaxed [border-radius:var(--radius-squircle)]! sm:h-auto sm:min-h-28"
      >
        <div className="mb-2 flex items-center gap-2">
          <span className="grid size-9 shrink-0 place-items-center rounded-squircle border border-primary/20 bg-primary/10 text-primary">
            <ActiveIcon size={17} aria-hidden="true" />
          </span>
          <div>
            <p className="text-xs font-medium text-muted-foreground">
              {t("currentBehavior")}
            </p>
            <p className="font-semibold">
              <bdi>{ruleCode(active)}</bdi> · {t(`rules.${active}.label`)}
            </p>
          </div>
        </div>
        <p className="mt-1">{t(`rules.${active}.behavior`, { maximum })}</p>
        {active === "BR03" &&
          passPercentage !== undefined &&
          finalMinimumPercentage !== undefined && (
            <p className="mt-2 text-xs font-medium text-muted-foreground">
              {t("passLimits", {
                pass: passPercentage,
                final: finalMinimumPercentage,
              })}
            </p>
          )}
        {active === "BR10" && lowIc !== undefined && (
          <p className="mt-2 text-xs font-medium text-muted-foreground">
            {lowIc && lowIcRange
              ? t("lowIcEnabled", {
                  min: lowIcRange[0],
                  max: lowIcRange[1],
                  maximum,
                })
              : t("lowIcPending")}
            {midtermReviewBelow !== undefined && (
              <> {t("lowIcBoundary", { threshold: midtermReviewBelow })}</>
            )}
          </p>
        )}
      </div>
      <div
        className="min-w-0 rounded-squircle border bg-background [border-radius:var(--radius-squircle)]!"
        onPointerOver={(event) => {
          if (event.pointerType === "mouse") setHovered(ruleAt(event.target));
        }}
        onPointerOut={(event) => {
          if (event.pointerType === "mouse")
            setHovered(ruleAt(event.relatedTarget));
        }}
        onFocus={(event) => setFocused(ruleAt(event.target))}
        onBlur={(event) => setFocused(ruleAt(event.relatedTarget))}
        onClick={(event) => {
          const rule = ruleAt(event.target);
          if (rule) setSelected(rule);
        }}
        onKeyDown={(event) => {
          const rule = ruleAt(event.target);
          if (rule && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            setSelected(rule);
          }
        }}
      >
        {status === "loading" && (
          <p role="status" className="p-3 text-muted-foreground">
            {t("loading")}
          </p>
        )}
        {status === "fallback" && (
          <ul className="grid grid-cols-2 gap-2 p-3">
            {ruleIds.map((key) => (
              <li key={key}>
                <button
                  type="button"
                  data-coursework-rule={key}
                  aria-controls={detailsId}
                  aria-pressed={key === selected}
                  className="w-full rounded-squircle border px-2 py-1 text-start focus-visible:outline-2 focus-visible:outline-primary aria-pressed:border-primary"
                >
                  <bdi>{ruleCode(key)}</bdi> · {t(`rules.${key}.label`)}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="max-h-[46vh] overflow-auto">
          <div
            ref={chart}
            dir="ltr"
            className="mx-auto min-w-72 max-w-xl px-2 py-1 [&>svg]:mx-auto [&>svg]:w-full"
          />
        </div>
      </div>
    </div>
  );
}

export function CourseworkRulesDiagram(props: CourseworkRulesProps) {
  const t = useTranslations("control.courseworkRules");
  return (
    <HelpNote title={t("title")} icon={<Workflow aria-hidden="true" />}>
      <RulesChart {...props} />
    </HelpNote>
  );
}
