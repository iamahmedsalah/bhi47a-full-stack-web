"use client";

import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import api, { getApiErrorMessage } from "@/lib/api";
import { LoadingState, ErrorState } from "@/components/ui/feedback";
import { useAuth } from "@/providers/auth-provider";
import { getUserDisplayName } from "@/lib/user-name";
import { getStudentResultsStatus } from "@/features/grades/api";
import {
  StudentResultView,
  type StudentAcademicSummary,
  type StudentResultGrade,
} from "@/features/grades/components/student-result-view";

export default function StudentResultsPage() {
  const tCommon = useTranslations("common");
  const locale = useLocale() === "en" ? "en" : "ar";
  const { user } = useAuth();

  const resultsQuery = useQuery({
    queryKey: ["student-results"],
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const res = await api.get<StudentResultGrade[]>("/students/me/results");
      return res.data;
    },
  });

  const profileQuery = useQuery({
    queryKey: ["student-profile"],
    refetchInterval: 60_000,
    queryFn: async () => {
      const res = await api.get<StudentAcademicSummary>("/students/me/profile");
      return res.data;
    },
  });

  const statusQuery = useQuery({
    queryKey: ["student-results-status"],
    queryFn: getStudentResultsStatus,
    refetchInterval: 60_000,
  });

  const [visibilityNow, setVisibilityNow] = useState(() => Date.now());
  const statusRefetch = statusQuery.refetch;
  const resultsRefetch = resultsQuery.refetch;
  const previousVisibilityVersion = React.useRef<string | undefined>(undefined);
  React.useEffect(() => {
    const version = statusQuery.data?.visibilityVersion;
    if (!version) return;
    if (
      previousVisibilityVersion.current &&
      previousVisibilityVersion.current !== version
    ) {
      void resultsRefetch();
    }
    previousVisibilityVersion.current = version;
  }, [statusQuery.data?.visibilityVersion, resultsRefetch]);
  React.useEffect(() => {
    const next = [statusQuery.data?.openAt, statusQuery.data?.closeAt]
      .filter((value): value is string => Boolean(value))
      .map((value) => Date.parse(value))
      .filter((value) => value > visibilityNow)
      .sort((a, b) => a - b)[0];
    if (!next) return;
    const timer = setTimeout(
      () => {
        setVisibilityNow(Date.now());
        void statusRefetch();
        void resultsRefetch();
      },
      Math.min(Math.max(0, next - Date.now()), 2_147_483_647),
    );
    return () => clearTimeout(timer);
  }, [
    statusQuery.data?.openAt,
    statusQuery.data?.closeAt,
    visibilityNow,
    statusRefetch,
    resultsRefetch,
  ]);

  if (
    resultsQuery.isLoading ||
    statusQuery.isLoading ||
    profileQuery.isLoading
  ) {
    return <LoadingState title={tCommon("loading")} />;
  }

  if (resultsQuery.isError) {
    return (
      <ErrorState
        description={getApiErrorMessage(resultsQuery.error)}
        error={resultsQuery.error}
        onRetry={() => resultsQuery.refetch()}
      />
    );
  }

  const deadlineEnded = Boolean(
    statusQuery.data?.closeAt &&
    visibilityNow >= Date.parse(statusQuery.data.closeAt),
  );
  const statusData =
    deadlineEnded && statusQuery.data
      ? { ...statusQuery.data, isOpen: false, reason: "ended" as const }
      : statusQuery.data;
  return (
    <StudentResultView
      locale={locale}
      statusData={statusData}
      results={resultsQuery.data ?? []}
      academic={profileQuery.data}
      studentName={getUserDisplayName(user, locale)}
      studentCode={user?.studentCode}
    />
  );
}
