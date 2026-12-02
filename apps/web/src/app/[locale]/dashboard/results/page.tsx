"use client";

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import api, { getApiErrorMessage } from "@/lib/api";
import { LoadingState, ErrorState } from "@/components/ui/feedback";
import { useAuth } from "@/providers/auth-provider";
import { getUserDisplayName } from "@/lib/user-name";
import { getStudentResultsStatus, type StudentResultsStatusData } from "@/features/grades/api";
import {
  StudentResultView,
  type StudentAcademicSummary,
  type StudentResultGrade,
} from "@/features/grades/components/student-result-view";

export default function StudentResultsPage() {
  const tCommon = useTranslations("common");
  const locale = useLocale() === "en" ? "en" : "ar";
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [statusInterval] = useState(() => 45_000 + Math.floor(Math.random() * 15_001));
  const pageQuery = useQuery({
    queryKey: ["student-results-page", user?._id],
    refetchOnWindowFocus: false,
    enabled: Boolean(user?._id),
    queryFn: async ({ signal }) => {
      const res = await api.get<{
        results: StudentResultGrade[];
        academic: StudentAcademicSummary | null;
        status: StudentResultsStatusData;
      }>("/students/me/results-page", { signal });
      queryClient.setQueryData(["student-results-status", user?._id], res.data.status);
      return res.data;
    },
  });

  const statusQuery = useQuery({
    queryKey: ["student-results-status", user?._id],
    queryFn: ({ signal }) => getStudentResultsStatus(signal),
    enabled: Boolean(pageQuery.data),
    staleTime: statusInterval,
    refetchInterval: statusInterval,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
  });

  const [windowCheckDelay] = useState(() => Math.random() * 15_000);
  const [visibilityNow, setVisibilityNow] = useState(() => Date.now());
  const statusRefetch = statusQuery.refetch;
  const resultsRefetch = pageQuery.refetch;
  const pageStatus = pageQuery.data?.status;
  const polledStatus = statusQuery.dataUpdatedAt > pageQuery.dataUpdatedAt ? statusQuery.data : undefined;
  const latestStatus = polledStatus ?? pageStatus;
  const pageIsCurrent = pageStatus?.visibilityVersion === latestStatus?.visibilityVersion &&
    pageStatus?.isOpen === latestStatus?.isOpen;

  React.useEffect(() => {
    if (pageIsCurrent || !latestStatus?.isOpen || !polledStatus) return;
    const timer = setTimeout(() => { void resultsRefetch(); }, Math.random() * 3_000);
    return () => clearTimeout(timer);
  }, [latestStatus, pageIsCurrent, polledStatus, resultsRefetch]);
  React.useEffect(() => {
    const next = [latestStatus?.openAt, latestStatus?.closeAt]
      .filter((value): value is string => Boolean(value))
      .map((value) => Date.parse(value))
      .filter((value) => value > visibilityNow)
      .sort((a, b) => a - b)[0];
    if (!next) return;
    const timer = setTimeout(
      () => {
        setVisibilityNow(Date.now());
      },
      Math.min(Math.max(0, next - Date.now()), 2_147_483_647),
    );
    return () => clearTimeout(timer);
  }, [
    latestStatus?.openAt,
    latestStatus?.closeAt,
    visibilityNow,
  ]);
  React.useEffect(() => {
    const opensAt = Date.parse(latestStatus?.openAt ?? "");
    if (latestStatus?.reason !== "not_started" || visibilityNow < opensAt) return;
    const timer = setTimeout(() => { void statusRefetch(); }, windowCheckDelay);
    return () => clearTimeout(timer);
  }, [latestStatus?.openAt, latestStatus?.reason, statusRefetch, visibilityNow, windowCheckDelay]);

  if (!user?._id || pageQuery.isLoading) {
    return <LoadingState title={tCommon("loading")} />;
  }

  if (pageQuery.isError || statusQuery.isError) {
    const error = statusQuery.error ?? pageQuery.error;
    return (
      <ErrorState
        description={getApiErrorMessage(error)}
        error={error}
        onRetry={() => statusQuery.isError ? statusRefetch() : resultsRefetch()}
      />
    );
  }

  const deadlineEnded = Boolean(
    latestStatus?.closeAt && visibilityNow >= Date.parse(latestStatus.closeAt),
  );
  const statusData = deadlineEnded && latestStatus
    ? { ...latestStatus, isOpen: false, reason: "ended" as const }
    : latestStatus;
  if (statusData?.isOpen && !pageIsCurrent) {
    return <LoadingState title={tCommon("loading")} />;
  }
  const showResults = pageIsCurrent && Boolean(statusData?.isOpen);
  return (
    <StudentResultView
      locale={locale}
      statusData={statusData}
      results={showResults ? pageQuery.data?.results ?? [] : []}
      academic={showResults ? pageQuery.data?.academic ?? undefined : undefined}
      studentName={getUserDisplayName(user, locale)}
      studentCode={user?.studentCode}
    />
  );
}
