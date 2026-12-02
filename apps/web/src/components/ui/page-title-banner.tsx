'use client';

import React from 'react';
import { cn } from '@/lib/cn';

interface PageTitleBannerProps {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  icon?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}

export function PageTitleBanner({
  title,
  subtitle,
  eyebrow,
  icon,
  children,
  className,
}: PageTitleBannerProps) {
  const shouldShowSubtitle = Boolean(subtitle && subtitle !== title);

  return (
    <section
      data-page-title-banner=""
      className={cn(
        'min-w-0 overflow-hidden rounded-2xl border border-border/70 bg-card/90 p-4 shadow-[var(--shadow-glow)] backdrop-blur sm:p-5 md:p-6',
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-3 sm:gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div data-page-title-identity="" className="min-w-0 space-y-2">
          <div data-page-title-eyebrow={eyebrow && eyebrow !== title ? 'explicit' : 'duplicate'} className="inline-flex max-w-full items-center gap-2 rounded-squircle border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
            {icon && <span aria-hidden="true" className="shrink-0">{icon}</span>}
            <span data-page-title-eyebrow-label="" className="truncate">{eyebrow ?? title}</span>
          </div>
          <div className="space-y-1">
            <h1 className="text-balance text-[clamp(1.25rem,4.8vw,1.5rem)] font-bold leading-tight wrap-anywhere text-foreground drop-shadow md:text-3xl">
              {title}
            </h1>
            {shouldShowSubtitle && (
              <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {children && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 lg:justify-end">
            {children}
          </div>
        )}
      </div>
    </section>
  );
}
