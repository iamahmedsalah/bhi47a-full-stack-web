import { useQuery } from "@tanstack/react-query";
import api from "@/lib/api";

export const googleSignInKeys = {
  capabilities: ["google-sign-in", "capabilities"] as const,
  settings: ["google-sign-in", "settings"] as const,
};

interface GoogleSignInSettings {
  configured: boolean;
  studentLoginEnabled: boolean;
}

export async function getGoogleSignInSettings() {
  return (await api.get<GoogleSignInSettings>("/auth/google/settings")).data;
}

export async function updateGoogleSignInSettings(studentLoginEnabled: boolean) {
  return (
    await api.patch<GoogleSignInSettings>("/auth/google/settings", {
      studentLoginEnabled,
    })
  ).data;
}

export function useGoogleSignInCapabilities() {
  return useQuery({
    queryKey: googleSignInKeys.capabilities,
    queryFn: async () =>
      (await api.get<{ enabled: boolean }>("/auth/google/capabilities")).data,
    refetchInterval: 30_000,
    retry: false,
  });
}
