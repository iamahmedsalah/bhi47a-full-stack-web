'use client';

import React from 'react';
import { cn } from '@/lib/cn';

interface StatCardProps {
  /** Card title */
  title: string;
  /** Main value to display */
  value: string | number;
  /** Lucide icon */
  icon: React.ReactNode;
  /** Accent color (hex) */
  color: string;
  /** Optional trend / subtitle text */
  subtitle?: string;
  footer?: React.ReactNode;
  compact?: boolean;
  /** Extra classNames */
  className?: string;
}

/**
 * Reusable stat card with icon, value, and accent color.
 * Used for dashboard overview, complaint stats, etc.
 */
export function StatCard({
  title,
  value,
  icon,
  color,
  subtitle,
  footer,
  compact = false,
  className,
}: StatCardProps) {
  return (
    <div
      className={cn(
        'overflow-hidden rounded-squircle border border-border/70 bg-card/90 shadow-[var(--shadow-glow)] backdrop-blur transition-all duration-300 hover:border-primary/40 hover:bg-card-hover/70',
        compact ? 'p-2.5 sm:p-3' : 'p-4',
        className,
      )}
    >
      <div className={cn('flex items-start justify-between', compact ? 'gap-2' : 'gap-4')}>
        <div className="min-w-0 space-y-1.5">
          <p className={cn('text-xs font-medium text-muted-foreground', !compact && 'truncate')}>{title}</p>
          <p className={cn('font-bold leading-tight text-foreground', compact ? 'text-base tabular-nums sm:text-lg' : 'text-2xl')}>{value}</p>
          {subtitle && (
            <p className="text-xs leading-5 text-muted-foreground">{subtitle}</p>
          )}
        </div>
        <div
          className={cn('flex shrink-0 items-center justify-center rounded-squircle border', compact ? 'size-8' : 'size-11')}
          style={{
            backgroundColor: `${color}20`,
            borderColor: `${color}70`,
            color,
          }}
        >
          {icon}
        </div>
      </div>
      {footer && <div className="mt-3">{footer}</div>}
    </div>
  );
}

/* ─── StatCardRow ─────────────────────────────────────── */
interface StatCardRowProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * Grid wrapper for StatCards — auto-responsive columns.
 */
export function StatCardRow({ children, className }: StatCardRowProps) {
  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4',
        className,
      )}
    >
      {children}
    </div>
  );
}
