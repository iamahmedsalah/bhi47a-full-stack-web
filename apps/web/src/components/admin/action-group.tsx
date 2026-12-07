'use client';

import type { ReactNode } from 'react';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, Settings2 } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { cn } from '@/lib/cn';

export interface AdminAction {
  id: string;
  label: string;
  title?: string;
  icon: ReactNode;
  shortcut?: boolean;
  busy?: boolean;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  className?: string;
  detail?: ReactNode;
  onSelect: () => void | Promise<void>;
  disabled?: boolean;
}

type AdminActionGroupProps = {
  actions: readonly (AdminAction | false | null | undefined)[];
  rtl: boolean;
};

export function AdminActionGroup({ actions, rtl }: AdminActionGroupProps) {
  const visibleActions = actions.filter((action): action is AdminAction => Boolean(action));
  if (visibleActions.length === 0) return null;

  const label = rtl ? 'أدوات الصفحة' : 'Page tools';
  const singleAction = visibleActions.length === 1;
  const menuActions = singleAction ? [] : visibleActions.filter((action) => !action.shortcut);

  return (
    <div data-admin-action-group="" dir={rtl ? 'rtl' : 'ltr'} className="flex min-w-0 flex-wrap items-center gap-2">
      {visibleActions.map((action) => {
        const compact = action.shortcut || singleAction;
        const contents = (
          <>
            <span aria-hidden="true" className="inline-flex shrink-0">{action.icon}</span>
            <span className={compact ? 'max-md:sr-only' : undefined}>{action.label}</span>
            {action.detail && <span className={compact ? 'hidden md:inline-flex' : undefined}>{action.detail}</span>}
          </>
        );
        const buttonClass = cn('rounded-squircle', action.className, compact
          ? 'max-md:size-11 max-md:shrink-0 max-md:gap-0 max-md:p-0 [&_svg]:max-md:m-0'
          : 'hidden md:inline-flex');

        return (
          <Button
            key={action.id}
            type="button"
            size={action.size ?? 'sm'}
            variant={action.variant ?? 'outline'}
            disabled={action.disabled}
            aria-busy={action.busy}
            onClick={action.onSelect}
            title={action.title ?? action.label}
            className={buttonClass}
          >
            {contents}
          </Button>
        );
      })}
      {menuActions.length > 0 && (
        <Menu.Root dir={rtl ? 'rtl' : 'ltr'} modal={false}>
          <Menu.Trigger asChild>
            <Button type="button" variant="outline" size="sm" className="h-11 min-w-0 max-w-full md:hidden">
              <Settings2 aria-hidden="true" />
              {label}
              <ChevronDown aria-hidden="true" />
            </Button>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content asChild align="end" sideOffset={6} collisionPadding={12}>
              <div
                dir={rtl ? 'rtl' : 'ltr'}
                className="z-50 min-w-48 max-w-[calc(100vw-1.5rem)] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl"
              >
                {menuActions.map((action) => {
                  const contents = (
                    <>
                      <span aria-hidden="true" className="inline-flex shrink-0 [&_svg]:size-4">{action.icon}</span>
                      <span className="min-w-0 flex-1 wrap-anywhere">{action.label}</span>
                      {action.detail}
                    </>
                  );
                  const itemClass = cn(
                    'flex min-h-11 cursor-pointer items-center gap-2 rounded-squircle px-2.5 py-1.5 text-sm outline-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-primary/10',
                    action.variant === 'destructive' && 'text-danger',
                  );
                  return (
                    <Menu.Item
                      key={action.id}
                      disabled={action.disabled}
                      aria-busy={action.busy}
                      onSelect={() => void action.onSelect()}
                      className={itemClass}
                    >
                      {contents}
                    </Menu.Item>
                  );
                })}
              </div>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      )}
    </div>
  );
}
