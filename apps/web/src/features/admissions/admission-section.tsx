"use client";
import type { ReactNode } from "react";

/** Shared hierarchy for admission tabs; actions stay separate from table filters. */
export function AdmissionSection({
  title,
  description,
  icon,
}: {
  title: string;
  description: string;
  icon: ReactNode;
}) {
  return (
    <header className="rounded-2xl border border-border/70 bg-card/80 p-4 sm:p-5">
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/10 text-primary">
          {icon}
        </span>
        <div className="min-w-0 space-y-1">
          <h2 className="text-lg font-bold text-foreground">{title}</h2>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            {description}
          </p>
        </div>
      </div>
    </header>
  );
}
