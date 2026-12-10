import { CircleAlert, LoaderCircle, RefreshCw, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function QuizRetryState({ isAr, message, onRetry, retrying = false, compact = false, icon: Icon = CircleAlert }: {
  isAr: boolean;
  message: string;
  onRetry: () => void;
  retrying?: boolean;
  compact?: boolean;
  icon?: LucideIcon;
}) {
  const RetryIcon = retrying ? LoaderCircle : RefreshCw;
  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className={cn('mx-auto flex w-full max-w-lg flex-col items-center justify-center px-4 text-center',
      compact ? 'gap-2 py-3' : 'min-h-56 gap-4 py-8')}>
      <div className={cn('grid place-items-center rounded-xl bg-destructive/10 text-destructive', compact ? 'size-8' : 'size-14')}>
        <Icon className={compact ? 'size-4' : 'size-7'} aria-hidden="true" />
      </div>
      <p role="alert" className={cn('leading-relaxed text-foreground', compact ? 'text-xs' : 'text-sm')}>{message}</p>
      <Button type="button" size={compact ? 'sm' : 'default'} variant="outline" className={compact ? undefined : 'min-h-11'} disabled={retrying} onClick={onRetry}>
        <RetryIcon className={retrying ? 'size-4 motion-safe:animate-spin' : 'size-4 text-primary'} aria-hidden="true" />
        {retrying ? (isAr ? 'جاري إعادة المحاولة…' : 'Retrying…') : (isAr ? 'إعادة المحاولة' : 'Retry')}
      </Button>
    </div>
  );
}
