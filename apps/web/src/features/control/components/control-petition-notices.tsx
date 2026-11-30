"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { getApiErrorDetails } from "@/lib/api";
import {
  controlKeys,
  listPetitionNotices,
  pollPetitionNotices,
  readPetitionNotice,
  type PetitionNotice,
} from "../api";

function noticeTitle(kind: PetitionNotice["kind"], isAr: boolean) {
  return kind === "submitted"
    ? isAr
      ? "طلب التماس جديد"
      : "New grade petition"
    : isAr
      ? "صدر قرار الالتماس"
      : "Grade petition decision";
}

export function useControlPetitionNotices({
  userId,
  enabled,
  locale,
  read,
  onOpen,
}: {
  userId: string | undefined;
  enabled: boolean;
  locale: string;
  read: "unread" | "all";
  onOpen: (open: boolean) => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const isAr = locale === "ar";
  const cursor = useRef<{ userId: string; value: string } | null>(null);
  const visibleToasts = useRef(new Set<string>());
  const [deniedUser, setDeniedUser] = useState<string>();
  const feed = useInfiniteQuery({
    queryKey: [...controlKeys.all, "petition-notices", userId, read],
    enabled: enabled && Boolean(userId),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      listPetitionNotices(read, pageParam, signal),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: 30_000,
  });
  const firstPage = feed.data?.pages[0];
  const baseline = firstPage?.latestCursor;
  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: [...controlKeys.all, "petition-notices", userId],
    });
    void queryClient.invalidateQueries({
      queryKey: controlKeys.petitionsSummary(),
    });
  }, [queryClient, userId]);
  const openNotice = useCallback(
    (notice: PetitionNotice) => {
      onOpen(false);
      const params = new URLSearchParams({
        academicYear: notice.academicYear,
        semester: notice.semester,
        petition: notice.petitionId,
      });
      router.push(`/${locale}/admin/control/petitions?${params}`);
      if (!notice.read)
        void readPetitionNotice(notice)
          .then(invalidate)
          .catch(() => invalidate());
    },
    [invalidate, locale, onOpen, router],
  );

  useEffect(() => {
    const active = visibleToasts.current;
    return () => {
      for (const id of active) toast.dismiss(id);
      active.clear();
    };
  }, [enabled, userId]);

  useEffect(() => {
    if (!enabled || !userId || !baseline) return;
    const activeCursor =
      cursor.current?.userId === userId
        ? cursor.current
        : { userId, value: baseline };
    cursor.current = activeCursor;
    const controller = new AbortController();
    let polling = false;
    const poll = async () => {
      if (polling || document.visibilityState !== "visible") return;
      polling = true;
      try {
        const updates = await pollPetitionNotices(
          activeCursor.value,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setDeniedUser((value) => (value === userId ? undefined : value));
        activeCursor.value = updates.latestCursor;
        if (!updates.items.length) return;
        invalidate();
        for (const notice of updates.items.filter((item) => !item.read)) {
          const id = `${notice.kind}:${notice.petitionId}`;
          try {
            const key = `control-petition-toasts:${userId}`;
            const shown = JSON.parse(
              localStorage.getItem(key) ?? "[]",
            ) as string[];
            if (shown.includes(id)) continue;
            localStorage.setItem(
              key,
              JSON.stringify([...shown.slice(-99), id]),
            );
          } catch {
            /* The feed cursor still prevents repeats in this tab. */
          }
          const toastId = `${userId}:${id}`;
          visibleToasts.current.add(toastId);
          toast(noticeTitle(notice.kind, isAr), {
            id: toastId,
            description: notice.courseCode,
            duration: 6_000,
            onDismiss: () => visibleToasts.current.delete(toastId),
            onAutoClose: () => visibleToasts.current.delete(toastId),
            action: {
              label: isAr ? "فتح الالتماس" : "Open petition",
              onClick: () => openNotice(notice),
            },
          });
        }
      } catch (error) {
        if (
          !controller.signal.aborted &&
          getApiErrorDetails(error).statusCode === 403
        ) {
          setDeniedUser(userId);
          for (const id of visibleToasts.current) toast.dismiss(id);
          visibleToasts.current.clear();
        }
      } finally {
        polling = false;
      }
    };
    const timer = window.setInterval(poll, 15_000);
    document.addEventListener("visibilitychange", poll);
    window.addEventListener("focus", poll);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
      window.removeEventListener("focus", poll);
    };
  }, [baseline, enabled, invalidate, isAr, openNotice, userId]);

  const visible =
    enabled && Boolean(userId) && deniedUser !== userId && !feed.isError;
  return {
    items: visible
      ? (feed.data?.pages.flatMap((page) => page.items) ?? [])
      : [],
    total: visible ? (firstPage?.total ?? 0) : 0,
    unread: visible ? (firstPage?.unreadCount ?? 0) : 0,
    isLoading: visible && feed.isLoading,
    hasMore: visible && feed.hasNextPage,
    loadingMore: feed.isFetchingNextPage,
    loadMore: () => void feed.fetchNextPage(),
    reload: () => {
      if (enabled && userId) void feed.refetch();
    },
    openNotice,
  };
}

export function ControlPetitionNoticeList({
  feed,
  locale,
}: {
  feed: ReturnType<typeof useControlPetitionNotices>;
  locale: string;
}) {
  const isAr = locale === "ar";
  const date = new Intl.DateTimeFormat(isAr ? "ar-EG" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Cairo",
  });
  const status = {
    APPROVED: isAr ? "مقبول" : "Approved",
    REJECTED: isAr ? "مرفوض" : "Rejected",
    PARTIALLY_APPROVED: isAr ? "مقبول جزئيًا" : "Partially approved",
    PENDING: isAr ? "قيد المراجعة" : "Pending",
  };
  return (
    <div className="space-y-2">
      {feed.items.map((notice) => (
        <button
          key={`${notice.kind}:${notice.petitionId}`}
          type="button"
          onClick={() => feed.openNotice(notice)}
          className="w-full space-y-2 rounded-xl border bg-background/50 p-3 text-start hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex items-center gap-2 text-sm font-semibold">
            {!notice.read && (
              <span
                className="size-2 shrink-0 rounded-full bg-primary"
                aria-label={isAr ? "غير مقروء" : "Unread"}
              />
            )}
            {noticeTitle(notice.kind, isAr)}
          </span>
          <span className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              <bdi>{notice.courseCode}</bdi>
              {notice.kind === "decided" && ` · ${status[notice.status]}`}
            </span>
            <time dateTime={notice.occurredAt}>
              {date.format(new Date(notice.occurredAt))}
            </time>
          </span>
        </button>
      ))}
      {feed.hasMore && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={feed.loadingMore}
          onClick={feed.loadMore}
        >
          {isAr ? "عرض المزيد" : "Load more"}
        </Button>
      )}
    </div>
  );
}
