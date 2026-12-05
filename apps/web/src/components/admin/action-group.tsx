'use client';

import type { ReactNode } from 'react';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';

export interface AdminAction {
  id: string;
  label: string;
  icon: ReactNode;
  onSelect: () => void | Promise<void>;
  disabled?: boolean;
  className?: string;
  detail?: ReactNode;
}

export function AdminActionGroup({ actions, rtl }: { actions: (AdminAction | null)[]; rtl: boolean }) {
  const visibleActions = actions.filter((action) => action !== null);
  if (visibleActions.length === 0) return null;

  const label = rtl ? 'أدوات الصفحة' : 'Page tools';

  return (
    <>
      <div className="hidden min-w-0 flex-wrap items-center gap-2 md:flex">
        {visibleActions.map((action) => (
          <Button
            key={action.id}
            type="button"
            size="sm"
            variant="outline"
            disabled={action.disabled}
            onClick={action.onSelect}
            className={cn('rounded-squircle', action.className)}
          >
            <span aria-hidden="true" className="shrink-0">{action.icon}</span>
            <span>{action.label}</span>
            {action.detail}
          </Button>
        ))}
      </div>
      <Menu.Root dir={rtl ? 'rtl' : 'ltr'}>
        <Menu.Trigger asChild>
          <Button type="button" variant="outline" size="sm" className="h-11 md:hidden">
            <Settings2 aria-hidden="true" />
            {label}
            <ChevronDown aria-hidden="true" />
          </Button>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content
            asChild
            align="end"
            sideOffset={6}
            collisionPadding={12}
          >
            <div dir={rtl ? 'rtl' : 'ltr'} className="z-50 min-w-48 max-w-[calc(100vw-1.5rem)] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl">
              {visibleActions.map((action) => (
                <Menu.Item
                  key={action.id}
                  disabled={action.disabled}
                  onSelect={() => void action.onSelect()}
                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-squircle px-2.5 py-1.5 text-sm outline-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-primary/10"
                >
                  <span aria-hidden="true" className="shrink-0">{action.icon}</span>
                  <span className="min-w-0 flex-1 wrap-anywhere">{action.label}</span>
                  {action.detail}
                </Menu.Item>
              ))}
            </div>
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
    </>
  );
}
