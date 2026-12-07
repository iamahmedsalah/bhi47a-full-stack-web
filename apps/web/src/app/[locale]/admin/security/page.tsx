import { PageTitleBanner } from "@/components/ui/page-title-banner";
import { PasskeyManager } from "@/components/auth/passkey-manager";
import { SessionManager } from "@/components/auth/session-manager";
import { PasskeySettings } from "@/components/auth/passkey-settings";
import { getTranslations } from "next-intl/server";
import { ShieldCheck } from "lucide-react";

export default async function AccountSecurityPage() {
  const t = await getTranslations("authSecurity");
  return (
    <div className="space-y-6">
      <PageTitleBanner title={t("title")} subtitle={t("overview")} icon={<ShieldCheck className="size-5" />} />
      <PasskeySettings />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <SessionManager />
        <PasskeyManager />
      </div>
    </div>
  );
}
