import { AlertCircle, CalendarClock, CheckCircle2 } from 'lucide-react';
import type { ComplaintIntakeStatus, ComplaintIntakeWindow } from '@student-portal/shared';
import { cn } from '@/lib/cn';
import { formatComplaintIntakeDate } from '../intake';

export function complaintIntakeLabel(status: ComplaintIntakeStatus, isAr: boolean) {
  switch (status) {
    case 'open': return isAr ? 'استقبال الشكاوى مفتوح' : 'Complaint intake is open';
    case 'scheduled': return isAr ? 'استقبال الشكاوى لم يبدأ بعد' : 'Complaint intake has not started';
    case 'expired': return isAr ? 'انتهت فترة استقبال الشكاوى' : 'The complaint intake window has ended';
    case 'closed': return isAr ? 'استقبال الشكاوى مغلق' : 'Complaint intake is closed';
  }
}

export function ComplaintIntakeNotice({ settings, status, locale }: {
  settings: ComplaintIntakeWindow;
  status: ComplaintIntakeStatus;
  locale: string;
}) {
  const isAr = locale === 'ar';
  const Icon = status === 'open' ? CheckCircle2 : status === 'scheduled' ? CalendarClock : AlertCircle;
  const dates = [
    { label: isAr ? 'الفتح' : 'Opens', value: settings.complaintOpenAt },
    { label: isAr ? 'الإغلاق' : 'Closes', value: settings.complaintCloseAt },
  ].filter(({ value }) => value != null);

  return (
    <section role="status" className={cn(
      'flex gap-3 rounded-xl border p-4 text-start',
      status === 'open' ? 'border-emerald-500/30 bg-emerald-500/10' :
        status === 'scheduled' ? 'border-amber-500/30 bg-amber-500/10' : 'border-destructive/30 bg-destructive/10',
    )}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 space-y-1.5">
        <p className="text-sm font-semibold">{complaintIntakeLabel(status, isAr)}</p>
        {dates.length > 0 && (
          <div className="space-y-1 text-xs text-muted-foreground">
            <dl className="space-y-1">
              {dates.map(({ label, value }) => value && (
                <div key={label} className="flex flex-wrap gap-x-2">
                  <dt>{label}</dt>
                  <dd><bdi>{formatComplaintIntakeDate(value, locale)}</bdi></dd>
                </div>
              ))}
            </dl>
            <p>{isAr ? 'بتوقيت القاهرة' : 'Cairo time'}</p>
          </div>
        )}
      </div>
    </section>
  );
}
