'use client';

import { useEffect, useRef, useState } from 'react';
import { nextQuizReleaseDelay, nextStudentQuizDelay, quizServerNow } from './release-utils';
import type { ReleaseDeadline } from './release-utils';

export function useQuizReleaseRefresh(
  snapshot: { quizzes: ReleaseDeadline[]; serverTime: string; receivedAt: number } | undefined,
  refetch: (options?: { cancelRefetch?: boolean }) => Promise<unknown>,
  student = false,
) {
  const [studentBoundaryTime, setStudentBoundaryTime] = useState(0);
  const processedThrough = useRef(-Infinity);
  useEffect(() => {
    if (!snapshot) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer !== undefined) clearTimeout(timer);
      if (!student && document.visibilityState === 'hidden') return;
      const serverNow = quizServerNow(snapshot);
      const delay = student
        ? nextStudentQuizDelay(snapshot.quizzes, serverNow, processedThrough.current)
        : nextQuizReleaseDelay(snapshot.quizzes, serverNow);
      if (delay !== undefined) timer = setTimeout(refresh, delay);
    };
    const refresh = () => {
      if (student) {
        processedThrough.current = Math.max(processedThrough.current, quizServerNow(snapshot));
        setStudentBoundaryTime(processedThrough.current);
        schedule();
      }
      void refetch({ cancelRefetch: false });
    };
    const onVisible = () => {
      if (document.visibilityState !== 'hidden') refresh();
      else if (!student && timer !== undefined) clearTimeout(timer);
    };
    schedule();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [snapshot, refetch, student]);
  return studentBoundaryTime;
}
