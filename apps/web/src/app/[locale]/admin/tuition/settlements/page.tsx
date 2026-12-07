import { Wallet } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { PageTitleBanner } from '@/components/ui/page-title-banner';
import { AdmissionFollowupsPanel } from '@/features/admissions/enrollment-admin-tools';

export default async function TuitionSettlementsPage() {
  const t = await getTranslations('admissions');
  return (
    <div className="space-y-4">
      <PageTitleBanner title={t('lifecycle.settlement')} icon={<Wallet className="size-5" />} />
      <AdmissionFollowupsPanel kind="settlement" showTitle={false} />
    </div>
  );
}
