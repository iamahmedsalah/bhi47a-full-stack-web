'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getComplaintIntakeStatus, type ComplaintIntakeWindow } from '@student-portal/shared';
import { complaintKeys, getPublicComplaintSettings } from './api';
import { CAIRO_TIME_ZONE } from '@/lib/cairo-time';

export function useComplaintIntakeStatus(settings?: ComplaintIntakeWindow | null) {
  const [now, setNow] = useState(Date.now);
  const opens = settings?.complaintOpenAt;
  const closes = settings?.complaintCloseAt;
  useEffect(() => {
    const next = [opens, closes]
      .map((value) => value ? new Date(value).getTime() : 0)
      .filter((value) => value > now)
      .sort((a, b) => a - b)[0];
    if (next === undefined) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, next - Date.now())));
    return () => window.clearTimeout(timer);
  }, [now, opens, closes]);

  return settings ? getComplaintIntakeStatus(settings, now) : undefined;
}

export function usePublicComplaintIntake() {
  const { data: settings } = useQuery({
    queryKey: complaintKeys.publicSettings(),
    queryFn: ({ signal }) => getPublicComplaintSettings(signal),
    refetchInterval: 15_000,
    refetchOnWindowFocus: 'always',
  });
  return { settings, status: useComplaintIntakeStatus(settings) };
}

export function formatComplaintIntakeDate(value: string | Date, locale: string) {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: CAIRO_TIME_ZONE,
  }).format(new Date(value));
}
