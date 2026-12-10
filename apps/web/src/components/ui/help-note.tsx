"use client";

import * as Collapsible from "@radix-ui/react-collapsible";
import { ChevronDown, Info } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

export function HelpNote({
  title,
  children,
  icon,
  className,
  triggerClassName,
}: {
  title: ReactNode;
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
  triggerClassName?: string;
}) {
  return (
    <Collapsible.Root className={cn("min-w-0 text-start", className)}>
      <Collapsible.Trigger asChild>
        <Button
          type="button"
          variant={null}
          size="sm"
          className={cn(
            "group h-auto min-h-11 max-w-full justify-start whitespace-normal py-2 text-start font-semibold md:min-h-9",
            "border border-input bg-background hover:inset-shadow-[0_0_0_100vmax_#00000014] motion-safe:transition-shadow",
            triggerClassName,
          )}
        >
          {icon ?? <Info aria-hidden="true" />}
          <span>{title}</span>
          <ChevronDown
            className="motion-safe:transition-transform group-data-[state=open]:rotate-180"
            aria-hidden="true"
          />
        </Button>
      </Collapsible.Trigger>
      <Collapsible.Content className="mt-2 rounded-xl border border-border/70 bg-card p-3 text-xs leading-6" role="note">
        {children}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
