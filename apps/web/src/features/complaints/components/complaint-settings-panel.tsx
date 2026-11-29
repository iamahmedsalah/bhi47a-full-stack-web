'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  CalendarClock,
  Eye,
  CheckCircle2,
  Play,
  ShieldAlert,
  Settings,
  ArrowLeft,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DateTimePicker } from '@/components/ui/date-time-picker';
import { cn } from '@/lib/cn';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { cairoDateTimeToIso, toCairoDateTimeLocal } from '@/lib/cairo-time';
import type { ComplaintSettings, ComplaintSettingsUpdate } from '../api';
import { formatComplaintIntakeDate, useComplaintIntakeStatus } from '../intake';
import { ComplaintIntakeNotice, complaintIntakeLabel } from './complaint-intake-notice';

export interface ComplaintSettingsPanelProps {
  settings: ComplaintSettings | null;
  isUpdating: boolean;
  handleUpdateSettings: (patch: ComplaintSettingsUpdate) => Promise<boolean>;
  targetStudentCode: string;
  setTargetStudentCode: (code: string) => void;
  handleStudentCodeStatus: (disable: boolean) => void;
  isAr: boolean;
  locale: string;
}

export function ComplaintSettingsPanel({
  settings,
  isUpdating,
  handleUpdateSettings,
  targetStudentCode,
  setTargetStudentCode,
  handleStudentCodeStatus,
  isAr,
  locale,
}: ComplaintSettingsPanelProps) {
  const [draft, setDraft] = useState<{ opening?: string; closing?: string }>({});
  const savedOpening = toCairoDateTimeLocal(settings?.complaintOpenAt ?? undefined);
  const savedClosing = toCairoDateTimeLocal(settings?.complaintCloseAt ?? undefined);
  const windowOpenAt = draft.opening ?? savedOpening;
  const windowCloseAt = draft.closing ?? savedClosing;
  const opening = !windowOpenAt ? null : windowOpenAt === savedOpening
    ? settings?.complaintOpenAt : cairoDateTimeToIso(windowOpenAt);
  const closing = !windowCloseAt ? null : windowCloseAt === savedClosing
    ? settings?.complaintCloseAt : cairoDateTimeToIso(windowCloseAt);
  const invalidOpening = Boolean(windowOpenAt && !opening);
  const invalidClosing = Boolean(windowCloseAt && !closing);
  const invalidOrder = Boolean(opening && closing && Date.parse(closing) <= Date.parse(opening));
  const validationError = invalidOpening || invalidClosing
    ? (isAr ? 'اختَر تاريخًا ووقتًا صالحين بتوقيت القاهرة.' : 'Choose a valid date and time in Cairo.')
    : invalidOrder
      ? (isAr ? 'وقت الإغلاق لازم يكون بعد وقت الفتح.' : 'Closing time must be after opening time.')
      : null;
  const savedStatus = useComplaintIntakeStatus(settings);
  const draftSettings = settings && !validationError ? {
    complaintsSystemOpen: opening || closing ? true : settings.complaintsSystemOpen,
    complaintOpenAt: opening,
    complaintCloseAt: closing,
  } : null;
  const hasDateEdits = windowOpenAt !== savedOpening || windowCloseAt !== savedClosing;
  const previewSettings = hasDateEdits ? draftSettings : settings;
  const previewStatus = useComplaintIntakeStatus(previewSettings);
  const actionDisabled = !settings || isUpdating;
  const handleSave = async () => {
    if (draftSettings && await handleUpdateSettings(draftSettings)) setDraft({});
  };
  const handleOpenNow = async () => {
    if (await handleUpdateSettings({
      complaintsSystemOpen: true,
      complaintOpenAt: null,
      complaintCloseAt: null,
    })) setDraft({});
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[1.3fr_0.7fr]">
      <Card className="border-border/70 bg-card/90 p-5 shadow-[var(--shadow-glow)]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <CalendarClock className="h-5 w-5 text-primary" />
              <h2 className="text-lg font-bold text-foreground">
                {isAr ? 'إعدادات استقبال الشكاوى' : 'Complaints System Settings'}
              </h2>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {isAr
                ? 'تحكم في فترة فتح البلاغات للطلاب مع إمكانية الفتح أو الإغلاق الفوري.'
                : 'Control opening/closing windows for students and force override system status.'}
            </p>
          </div>
          {savedStatus && (
            <Badge
              role="status"
              className={cn(
                'w-fit gap-2 rounded-squircle border px-3 py-1',
                savedStatus === 'open'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : savedStatus === 'scheduled'
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                    : 'border-red-500/30 bg-red-500/10 text-red-200',
              )}
            >
              {complaintIntakeLabel(savedStatus, isAr)}
            </Badge>
          )}
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-2 text-start">
          <div className="space-y-2">
            <Label htmlFor="complaint-opening-time">{isAr ? 'وقت فتح استقبال الشكاوى' : 'Opening Date'}</Label>
            <DateTimePicker
              id="complaint-opening-time"
              value={windowOpenAt}
              onChange={(opening) => setDraft((current) => ({ ...current, opening }))}
              timeZone="Africa/Cairo"
              disabled={actionDisabled}
              isError={invalidOpening || invalidOrder}
              placeholder={locale === 'ar' ? 'حدد وقت الفتح' : 'Select opening time'}
              locale={locale}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="complaint-closing-time">{isAr ? 'وقت إغلاق استقبال الشكاوى' : 'Closing Date'}</Label>
            <DateTimePicker
              id="complaint-closing-time"
              value={windowCloseAt}
              onChange={(closing) => setDraft((current) => ({ ...current, closing }))}
              timeZone="Africa/Cairo"
              disabled={actionDisabled}
              isError={invalidClosing || invalidOrder}
              placeholder={locale === 'ar' ? 'حدد وقت الإغلاق' : 'Select closing time'}
              locale={locale}
            />
          </div>

          <div className="text-xs text-muted-foreground md:col-span-2">
            {isAr ? 'المواعيد بتوقيت القاهرة' : 'Times are shown in Cairo time'}
            {validationError && (
              <p role="alert" className="mt-1 text-destructive">{validationError}</p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 md:col-span-2 pt-3 border-t border-border/40">
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground font-medium">
                {isAr ? 'سقف الشكاوى (Rate Limit):' : 'Complaint Rate Limit:'}
              </span>
              <span className="text-xs font-mono font-bold text-primary bg-primary/10 border border-primary/20 px-2.5 py-0.5 rounded-squircle">
                {settings?.complaintDailyLimit ?? 3} {isAr ? 'شكاوى / 24 ساعة' : 'tickets / 24h'}
              </span>
            </div>
            <Link
              href={`/${locale}/admin/settings?tab=complaints`}
              className="inline-flex items-center gap-1.5 text-xs text-teal-400 hover:text-teal-300 font-semibold transition-colors"
            >
              <Settings className="h-3.5 w-3.5" />
              <span>{isAr ? 'تعديل السقف وتوزيع الأقسام في الإعدادات' : 'Configure Limit & Routing in Settings'}</span>
              <ArrowLeft className="h-3 w-3 rtl:rotate-0 rotate-180" />
            </Link>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" onClick={handleSave} disabled={actionDisabled || !!validationError} variant="secondary">
            <CheckCircle2 aria-hidden="true" />
            {isAr ? 'حفظ مواعيد الاستقبال' : 'Save intake schedule'}
          </Button>
          <Button type="button" onClick={handleOpenNow} disabled={actionDisabled}>
            <Play aria-hidden="true" />
            {isAr ? 'فتح الآن' : 'Open now'}
          </Button>
          <Button type="button" onClick={() => void handleUpdateSettings({ complaintsSystemOpen: false })} disabled={actionDisabled} variant="destructive">
            {isAr ? 'إغلاق الآن' : 'Close now'}
          </Button>
          <Dialog>
            <DialogTrigger asChild>
              <Button type="button" variant="outline" disabled={!draftSettings}>
                <Eye aria-hidden="true" />
                {isAr ? 'معاينة للطالب' : 'Preview as student'}
              </Button>
            </DialogTrigger>
            <DialogContent flush dir={isAr ? 'rtl' : 'ltr'} className="sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>{isAr ? 'معاينة استقبال الشكاوى' : 'Complaint intake preview'}</DialogTitle>
                <DialogDescription>{hasDateEdits
                  ? (isAr ? 'الحالة والمواعيد كما تظهر للطالب لو حفظت التعديلات.' : 'The status and dates students would see after saving.')
                  : (isAr ? 'الحالة والمواعيد المعروضة للطالب حاليًا.' : 'The status and dates students currently see.')}</DialogDescription>
              </DialogHeader>
              <DialogBody>
                {previewSettings && previewStatus && <ComplaintIntakeNotice settings={previewSettings} status={previewStatus} locale={locale} />}
              </DialogBody>
            </DialogContent>
          </Dialog>
        </div>

        {settings?.updatedAt && (
          <p className="mt-3 text-xs text-muted-foreground">
            {isAr ? 'آخر تحديث' : 'Last update'} <bdi>{formatComplaintIntakeDate(settings.updatedAt, locale)}</bdi>
          </p>
        )}
      </Card>

      <Card className="border-border/70 bg-card/90 p-5 shadow-[var(--shadow-glow)]">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-red-300" />
          <h2 className="text-lg font-bold text-foreground">
            {isAr ? 'إدارة أكواد الطلاب' : 'Blacklist Student Codes'}
          </h2>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {isAr
            ? 'فعّل أو عطّل قدرة كود طالب على إنشاء بلاغات جديدة.'
            : 'Enable or disable student codes from submitting complaint tickets.'}
        </p>

        <div className="mt-4 space-y-3">
          <Input
            value={targetStudentCode}
            onChange={(event) =>
              setTargetStudentCode(
                event.target.value.replace(/\D/g, '').slice(0, 12),
              )
            }
            placeholder={isAr ? 'ابحث بكود الطالب' : 'Search student code'}
            dir="ltr"
            className="text-center font-mono"
          />
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="destructive"
              disabled={actionDisabled || !targetStudentCode}
              onClick={() => handleStudentCodeStatus(true)}
              className="cursor-pointer bg-red-400/30 text-foreground disabled:cursor-not-allowed"
            >
              {isAr ? 'تعطيل الكود' : 'Disable Code'}
            </Button>
            <Button
              disabled={actionDisabled || !targetStudentCode}
              onClick={() => handleStudentCodeStatus(false)}
              className="cursor-pointer disabled:cursor-not-allowed"
            >
              {isAr ? 'تفعيل الكود' : 'Enable Code'}
            </Button>
          </div>
        </div>

        <div className="mt-4 max-h-24 space-y-1 overflow-y-auto border-t border-border/60 pt-3">
          {(settings?.blacklistedStudentCodes ?? []).length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {isAr ? 'لا توجد أكواد معطلة حالياً.' : 'No codes suspended currently.'}
            </p>
          ) : (
            settings?.blacklistedStudentCodes.map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setTargetStudentCode(code)}
                className="ms-1 rounded-md border border-border bg-surface px-2 py-1 font-mono text-xs text-foreground cursor-pointer"
              >
                {code}
              </button>
            ))
          )}
        </div>
      </Card>
    </div>
  );
}
