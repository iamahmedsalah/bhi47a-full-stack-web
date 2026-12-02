'use client';

import React from 'react';
import { useParams } from 'next/navigation';
import StudentSidebar from '@/components/student/sidebar';
import StudentHeader from '@/components/student/header';
import { Footer } from '@/components/ui/footer';
import { useUIStore } from '@/store/ui-store';
import { cn } from '@/lib/cn';
import { FcmInitializer } from '@/providers/fcm-initializer';
import dynamic from 'next/dynamic';
const StudentChatWidget = dynamic(() => import('@/features/ai/components/student-chat-widget').then(m => m.StudentChatWidget), { ssr: false });
import { useAuth } from '@/providers/auth-provider';
import { LoadingState } from '@/components/ui/feedback';

export default function StudentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const params = useParams();
  const locale = (params?.locale as string) || 'ar';
  const sidebarOpen = useUIStore((state) => state.sidebarOpen);
  const { user, loading, isLoggingOut } = useAuth();

  if (loading || isLoggingOut || !user || user.role !== 'student' || user.mustChangePassword) {
    return <LoadingState title={locale === 'ar' ? 'جارٍ التحقق من الجلسة...' : 'Checking session...'} />;
  }

  return (
    <div className="min-h-dvh">
      {/* FCM push notifications initializer */}
      <FcmInitializer />
      
      {/* Sidebar — fixed to start (left in LTR, right in RTL) */}
      <StudentSidebar />

      {/* Main Content — offset by sidebar width from start */}
      <div
        className={cn(
          'flex min-h-dvh min-w-0 flex-col motion-safe:transition-[margin] motion-safe:duration-300',
          sidebarOpen ? 'lg:ms-72' : 'lg:ms-28',
        )}
      >
        <StudentHeader />
        <main className="w-full min-w-0 flex-1 px-3 py-4 sm:p-4 md:p-6">
          {children}
        </main>

        <Footer role="student" locale={locale} />
      </div>

      {/* Student AI Chatbot Assistant */}
      <StudentChatWidget />
    </div>
  );
}
