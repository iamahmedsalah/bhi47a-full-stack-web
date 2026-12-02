import type { ReactNode } from 'react';
import { getMessages } from 'next-intl/server';
import { adminMessageNamespaces } from '@/i18n/admin-messages';
import { AdminMessagesProvider } from '@/i18n/admin-messages-provider';

export default async function AdminTemplate({ children }: { children: ReactNode }) {
  const messages = await getMessages();
  const adminMessages = Object.fromEntries(
    Object.entries(messages).filter(([namespace]) => adminMessageNamespaces.has(namespace)),
  );
  return <AdminMessagesProvider messages={adminMessages}>{children}</AdminMessagesProvider>;
}
