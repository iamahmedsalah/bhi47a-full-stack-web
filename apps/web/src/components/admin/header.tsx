'use client';
import { useHydrated } from "@/hooks/use-hydrated";

import React, { useState, useMemo } from 'react';
import { useParams } from 'next/navigation';

import { useTranslations } from 'next-intl';
import Image from 'next/image';
import Link from 'next/link';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query-keys';
import {
  listAdminNotifications,
  deleteAdminNotification,
  clearAllAdminNotifications,
  bulkDeleteAdminNotifications,
  getLocalizedNotification,
} from '@/lib/features/notifications';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import {
  Bell,
  Loader2,
  Inbox,
  Send,
  ExternalLink,
  Calendar,
  Trash2,
  CheckCheck,
  Menu,
  FileEdit,
  List,
  Upload,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { toast } from 'sonner';
import LangToggle from '@/components/ui/LangToggle';
import { Themes } from '@/components/ui/Themes';
import { useUIStore } from '@/store/ui-store';
import { useMaterialUploads } from '@/features/courses/material-upload-provider';
import { isUploadActive } from '@/features/courses/material-upload-queue';
import { MaterialUploadNotifications } from '@/features/courses/material-upload-status';
import { useAuth } from '@/providers/auth-provider';
import { PERMISSIONS } from '@student-portal/shared';
import { ControlPetitionNoticeList, useControlPetitionNotices } from '@/features/control/components/control-petition-notices';

const ADMIN_READ_STORAGE_KEY = 'sp_admin_read_notifications_v1';
const ADMIN_DISMISSED_STORAGE_KEY = 'sp_admin_dismissed_notifications_v1';

export default function AdminHeader() {
  const params = useParams();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const allowed = (permission: string) => user?.role === 'admin' || Boolean(user?.permissions?.includes(permission));
  const canReadNotifications = allowed(PERMISSIONS.NOTIFICATIONS_READ);
  const canSendNotifications = allowed(PERMISSIONS.NOTIFICATIONS_SEND);
  const canReadPetitions = allowed(PERMISSIONS.CONTROL_ACCESS) &&
    (allowed(PERMISSIONS.CONTROL_PETITIONS_CREATE) || allowed(PERMISSIONS.CONTROL_PETITIONS_APPROVE));
  const canDeleteSent = user?.role === 'admin';
  const locale = params.locale as string;
  const tNav = useTranslations('nav');
  const adminMobileSidebarOpen = useUIStore((state) => state.adminMobileSidebarOpen);
  const setAdminMobileSidebarOpen = useUIStore((state) => state.setAdminMobileSidebarOpen);

  const isAr = locale === 'ar';
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'all' | 'unread'>('unread');
  const [category, setCategory] = useState<'all' | 'petitions' | 'uploads' | 'sent'>('all');
  const petitionFeed = useControlPetitionNotices({
    userId: user?._id,
    enabled: canReadPetitions,
    locale,
    read: activeTab,
    onOpen: setIsNotificationsOpen,
  });
  const [readIds, setReadIds] = useState<string[]>([]);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);

  // Load read and dismissed notifications from localStorage
  const hydrated = useHydrated();
  const [restoredPreferences, setrestoredPreferences] = useState(false);
  if (hydrated && !restoredPreferences) {
    setrestoredPreferences(true);

    try {
      const storedRead = localStorage.getItem(ADMIN_READ_STORAGE_KEY);
      if (storedRead) {
        setReadIds(JSON.parse(storedRead));
      }
      const storedDismissed = localStorage.getItem(ADMIN_DISMISSED_STORAGE_KEY);
      if (storedDismissed) {
        setDismissedIds(JSON.parse(storedDismissed));
      }
    } catch {
      // ignore
    }

  }

  const saveReadIds = (ids: string[]) => {
    setReadIds(ids);
    try {
      localStorage.setItem(ADMIN_READ_STORAGE_KEY, JSON.stringify(ids));
    } catch {
      // ignore
    }
  };

  const saveDismissedIds = (ids: string[]) => {
    setDismissedIds(ids);
    try {
      localStorage.setItem(ADMIN_DISMISSED_STORAGE_KEY, JSON.stringify(ids));
    } catch {
      // ignore
    }
  };

  // Admin notifications query
  const notificationsQuery = useQuery({
    queryKey: queryKeys.notifications.adminList,
    queryFn: listAdminNotifications,
    staleTime: 60 * 1000,
    enabled: canReadNotifications,
  });

  const rawNotifications = useMemo(() => canReadNotifications ? notificationsQuery.data?.items || [] : [], [canReadNotifications, notificationsQuery.data?.items]);

  // Filter out any locally dismissed notifications
  const notifications = useMemo(
    () => rawNotifications.filter((item) => !dismissedIds.includes(item._id)),
    [rawNotifications, dismissedIds],
  );

  const unreadItems = useMemo(
    () => notifications.filter((item) => !readIds.includes(item._id)),
    [notifications, readIds],
  );

  const displayedNotifications = activeTab === 'unread' ? unreadItems : notifications;
  const unreadCount = unreadItems.length;
  const { tasks: uploadTasks } = useMaterialUploads();
  const uploadCount = uploadTasks.filter(task => isUploadActive(task) || task.status === 'failed').length;
  const categories = [
    { id: 'all', label: isAr ? 'الكل' : 'All', icon: Inbox, allowed: true },
    { id: 'petitions', label: isAr ? 'الالتماسات' : 'Petitions', icon: FileEdit, allowed: canReadPetitions },
    { id: 'uploads', label: isAr ? 'الرفع' : 'Uploads', icon: Upload, allowed: uploadTasks.length > 0 || allowed(PERMISSIONS.COURSE_MATERIALS_WRITE) },
    { id: 'sent', label: isAr ? 'المرسلة' : 'Sent', icon: Send, allowed: canReadNotifications },
  ] as const;
  const activeCategory = categories.some((item) => item.id === category && item.allowed) ? category : 'all';
  const showSent = canReadNotifications && (activeCategory === 'all' || activeCategory === 'sent');
  const showPetitions = canReadPetitions && (activeCategory === 'all' || activeCategory === 'petitions');
  const showUploads = activeCategory === 'uploads' || activeCategory === 'all';
  const categoryUnread = (showSent ? unreadCount : 0) + (showPetitions ? petitionFeed.unread : 0);
  const categoryTotal = (showSent ? notifications.length : 0) + (showPetitions ? petitionFeed.total : 0);
  const notificationBadgeCount = unreadCount + petitionFeed.unread + uploadCount;
  const anyVisible = (showUploads && uploadTasks.length > 0) ||
    (showPetitions && petitionFeed.items.length > 0) || (showSent && displayedNotifications.length > 0);
  const loadingNotifications = (showPetitions && petitionFeed.isLoading) || (showSent && notificationsQuery.isLoading);

  // Delete notification mutation
  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAdminNotification(id),
    onSuccess: (_, deletedId) => {
      toast.success(isAr ? 'تم حذف الإشعار بنجاح' : 'Notification deleted');
      saveDismissedIds(Array.from(new Set([...dismissedIds, deletedId])));
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications.adminList });
    },
    onError: () => {
      toast.error(isAr ? 'فشل حذف الإشعار' : 'Failed to delete notification');
    },
  });

  const handleMarkAllRead = () => {
    const allIds = Array.from(new Set([...readIds, ...notifications.map((n) => n._id)]));
    saveReadIds(allIds);
    toast.success(isAr ? 'تم تحديد جميع الإشعارات كمقروءة' : 'All marked as read');
  };

  const handleClearRead = async () => {
    const readToClear = notifications.filter((n) => readIds.includes(n._id)).map((n) => n._id);
    if (readToClear.length === 0) {
      toast.info(isAr ? 'لا توجد إشعارات مقروءة لمسحها' : 'No read notifications to clear');
      return;
    }

    const nextDismissed = Array.from(new Set([...dismissedIds, ...readToClear]));
    saveDismissedIds(nextDismissed);
    toast.success(isAr ? 'تم مسح الإشعارات المقروءة' : 'Read notifications cleared');

    try {
      await bulkDeleteAdminNotifications(readToClear);
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications.adminList });
    } catch {
      // Optimistic dismissal remains active in localStorage
    }
  };

  const handleClearAll = async () => {
    const allIds = notifications.map((n) => n._id);
    if (allIds.length === 0) return;

    const nextDismissed = Array.from(new Set([...dismissedIds, ...allIds]));
    saveDismissedIds(nextDismissed);
    toast.success(isAr ? 'تم مسح جميع الإشعارات' : 'All notifications cleared');

    try {
      await clearAllAdminNotifications();
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications.adminList });
    } catch {
      // Optimistic dismissal remains active
    }
  };

  const toggleItemRead = (id: string) => {
    if (readIds.includes(id)) {
      saveReadIds(readIds.filter((i) => i !== id));
    } else {
      saveReadIds([...readIds, id]);
    }
  };

  return (
    <header className="z-30 bg-card/90 backdrop-blur-xl border border-white/10 shadow-2xl min-w-0 rounded-2xl mx-3 mt-3 flex flex-col justify-between gap-2.5 p-2.5 sm:p-4 md:mx-6 md:mt-6 lg:flex-row lg:items-center lg:gap-4">
      {/* Right/Start section: Logo & Institute Name */}
      <div className="flex min-w-0 items-center gap-2.5 lg:flex-1 lg:gap-3">
        <Image
          src="https://res.cloudinary.com/dkocrxpu4/image/upload/w_112,h_112,c_limit,f_auto,q_auto/v1770685642/logo_k8bbtk.webp"
          alt={isAr ? 'شعار المعهد' : 'Institute Logo'}
          width={44}
          height={44}
          className="size-9 shrink-0 rounded object-contain sm:size-11"
          priority
        />
        <div className="text-start min-w-0 flex-1">
          <h2 className="text-sm md:text-base font-bold text-foreground/90 leading-tight">
            <span className="lg:hidden">{isAr ? 'المعهد العالي للإدارة والحاسبات' : 'Institute of Management & Computing'}</span>
            <span className="hidden lg:block">{isAr ? 'المعهد العالى للعلوم الادارية المتقدمة والحاسبات' : 'Higher Institute for Advanced Administrative Sciences & Computer'}</span>
          </h2>
          <span className="text-xs text-primary font-semibold flex items-center gap-1.5 mt-0.5">
            <span className="h-1.5 w-1.5 rounded-full bg-primary inline-block" />
            {isAr ? 'لوحة تحكم الإدارة الأكاديمية' : 'Admin Control Panel'}
          </span>
        </div>
        <button
          id="admin-navigation-trigger"
          type="button"
          onClick={() => setAdminMobileSidebarOpen(true)}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-squircle border border-white/10 bg-card/95 text-foreground lg:hidden"
          aria-label={tNav('openNavigation')}
          aria-expanded={adminMobileSidebarOpen}
          aria-controls="admin-mobile-navigation"
          aria-haspopup="dialog"
        >
          <Menu className="h-5 w-5" />
        </button>
      </div>

      {/* Left/End section: language switcher, themes, notifications */}
      <div className="flex w-full min-w-0 items-center justify-end gap-2 border-t border-border/70 pt-2 sm:gap-3 lg:w-auto lg:border-t-0 lg:pt-0">
        {/* Action Controls */}
        <div className="portal-header-actions flex items-center gap-2">
          <div className="h-6 w-[1px] bg-white/10 hidden lg:block" />
          <LangToggle hideLabel />
          <Themes />

          {/* Notifications Slide-out Drawer */}
          <Sheet open={isNotificationsOpen} onOpenChange={(open) => {
            setIsNotificationsOpen(open);
            if (open) petitionFeed.reload();
          }}>
            <SheetTrigger asChild>
              <button
                type="button"
                className="relative flex h-10 w-10 items-center rounded-squircle justify-center border border-border/80 bg-background/80 text-foreground transition-colors hover:text-primary hover:border-primary/50 cursor-pointer shadow-xs"
                aria-label={isAr ? 'الإشعارات' : 'Notifications'}
              >
                <Bell className="h-4 w-4" />
                {notificationBadgeCount > 0 && (
                  <span className="absolute top-1 end-1 flex min-h-4 min-w-4 items-center justify-center rounded-full bg-primary px-0.5 text-[10px] font-bold text-primary-foreground">
                    {notificationBadgeCount > 9 ? '9+' : notificationBadgeCount}
                  </span>
                )}
              </button>
            </SheetTrigger>
            <SheetContent
              side={isAr ? 'left' : 'right'}
              className="w-full sm:w-96 bg-card border-border shadow-2xl backdrop-blur-md p-6 flex flex-col h-full z-[100]"
            >
              <SheetHeader className="mb-3">
                <div className="flex items-center justify-between">
                  <SheetTitle className="text-lg font-bold text-foreground text-start flex items-center gap-2">
                    <Bell className="h-5 w-5 text-primary animate-wiggle" />
                    <span>{isAr ? 'إشعارات النظام' : 'Notifications'}</span>
                  </SheetTitle>
                  {canSendNotifications && (
                  <Link
                    href={`/${locale}/admin/notifications`}
                    onClick={() => setIsNotificationsOpen(false)}
                    className="text-[11px] font-semibold text-primary hover:underline flex items-center gap-1"
                  >
                    <span>{isAr ? 'إرسال إشعار' : 'Send'}</span>
                    <Send className="h-3 w-3" />
                  </Link>
                  )}
                </div>
              </SheetHeader>

              <nav data-admin-tab-strip="" aria-label={isAr ? 'أقسام الإشعارات' : 'Notification categories'} className="mb-3 flex flex-wrap gap-1.5">
                {categories.filter((item) => item.allowed).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={activeCategory === item.id}
                    onClick={() => setCategory(item.id)}
                    className={cn('inline-flex items-center gap-1.5 rounded-squircle border px-2.5 py-1.5 text-xs font-semibold', activeCategory === item.id
                      ? 'border-primary/40 bg-primary/15 text-primary'
                      : 'border-border text-muted-foreground hover:text-foreground')}
                  >
                    <item.icon aria-hidden="true" className="size-4" />
                    {item.label}
                  </button>
                ))}
              </nav>
              {/* Tabs: Unread vs All */}
              {activeCategory !== 'uploads' && <div className="flex border-b border-border/70 mb-3 text-start">
                <button
                  type="button"
                  aria-pressed={activeTab === 'unread'}
                  onClick={() => setActiveTab('unread')}
                  className={cn(
                    "flex min-h-11 flex-1 items-center justify-center gap-1.5 border-b-2 text-sm font-bold transition-all cursor-pointer",
                    activeTab === 'unread'
                      ? "border-primary text-primary"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Bell aria-hidden="true" className="size-4 shrink-0" />
                  {isAr ? `غير مقروءة (${categoryUnread})` : `Unread (${categoryUnread})`}
                </button>
                <button
                  type="button"
                  aria-pressed={activeTab === 'all'}
                  onClick={() => setActiveTab('all')}
                  className={cn(
                    "flex min-h-11 flex-1 items-center justify-center gap-1.5 border-b-2 text-sm font-bold transition-all cursor-pointer",
                    activeTab === 'all'
                      ? "border-primary text-primary"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  )}
                >
                  <List aria-hidden="true" className="size-4 shrink-0" />
                  {isAr ? `الكل (${categoryTotal})` : `All (${categoryTotal})`}
                </button>
              </div>}

              {/* Actions Header Bar: Mark all read / Clear */}
              {activeCategory === 'sent' && showSent && <div className="flex items-center justify-between mb-2 px-1">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="text-[11px] font-bold text-primary hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                    <span>{isAr ? 'تحديد الكل كمقروء' : 'Mark all read'}</span>
                  </button>
                )}
                <div className="ms-auto flex items-center gap-2">
                  {canDeleteSent && notifications.some((n) => readIds.includes(n._id)) && (
                    <button
                      type="button"
                      onClick={handleClearRead}
                      className="text-[11px] font-bold text-amber-500 hover:text-amber-600 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>{isAr ? 'مسح المقروء' : 'Clear read'}</span>
                    </button>
                  )}
                  {canDeleteSent && notifications.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearAll}
                      className="text-[11px] font-bold text-rose-500 hover:text-rose-600 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>{isAr ? 'مسح الكل' : 'Clear all'}</span>
                    </button>
                  )}
                </div>
              </div>}

              <div className="flex-1 overflow-y-auto space-y-3 custom-scroll pr-1">
                {showUploads && <MaterialUploadNotifications locale={locale} />}
                {showPetitions && <ControlPetitionNoticeList feed={petitionFeed} locale={locale} />}
                {loadingNotifications ? (
                  <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
                    <Loader2 className="h-6 w-6 animate-spin text-primary mb-2" />
                    <span className="text-xs">{isAr ? 'جاري تحميل الإشعارات...' : 'Loading notifications...'}</span>
                  </div>
                ) : !anyVisible ? (
                  <div className="flex flex-col items-center justify-center py-16 text-center text-muted-foreground">
                    <Inbox className="w-10 h-10 mb-2 opacity-40 text-muted-foreground" />
                    <p className="text-xs font-medium">
                      {activeTab === 'unread'
                        ? (isAr ? 'لا توجد إشعارات غير مقروءة' : 'No unread notifications')
                        : (isAr ? 'لا توجد إشعارات مسجلة حتى الآن' : 'No notifications recorded yet')}
                    </p>
                    {showSent && canSendNotifications && (
                    <Link
                      href={`/${locale}/admin/notifications`}
                      onClick={() => setIsNotificationsOpen(false)}
                      className="mt-3 text-xs text-primary hover:underline font-bold"
                    >
                      {isAr ? 'إرسال أول إشعار للطلاب' : 'Send notification to students'}
                    </Link>
                    )}
                  </div>
                ) : (
                  showSent && displayedNotifications.slice(0, 30).map((item) => {
                    const isRead = readIds.includes(item._id);
                    const loc = getLocalizedNotification(item, isAr);
                    const cleanBody = (loc.body || '').replace(/\s*\(undefined\)/g, '').trim();
                    return (
                      <div
                        key={item._id}
                        onClick={() => toggleItemRead(item._id)}
                        className={cn(
                          "p-3.5 transition-all border rounded-xl text-start space-y-2 cursor-pointer shadow-xs",
                          !isRead
                            ? "bg-card border-primary/50 hover:border-primary hover:bg-card/90"
                            : "bg-secondary/40 border-border/80 hover:bg-secondary/70 hover:border-border"
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h4 className="text-xs font-bold text-foreground leading-snug flex items-center gap-1.5">
                            {!isRead && (
                              <span className="inline-block h-2 w-2 rounded-full bg-primary shrink-0" />
                            )}
                            <bdi>{loc.title}</bdi>
                          </h4>
                          <span className="shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20">
                            {item.targetType === 'all'
                              ? (isAr ? 'الجميع' : 'All')
                              : item.targetType === 'level'
                              ? (isAr ? `المستوى ${item.targetLevel || ''}` : `Level ${item.targetLevel || ''}`)
                              : (isAr ? `طالب: ${item.targetStudentId?.studentCode || ''}` : `Student: ${item.targetStudentId?.studentCode || ''}`)}
                          </span>
                        </div>
                        <p className="text-[11px] leading-relaxed text-muted-foreground line-clamp-3">
                          <bdi>{cleanBody}</bdi>
                        </p>
                        <div className="flex items-center justify-between text-[10px] text-muted-foreground pt-1.5 border-t border-border/50">
                          <time className="font-mono flex items-center gap-1 font-medium">
                            <Calendar className="h-3 w-3 opacity-80" />
                            <bdi>{new Date(item.createdAt).toLocaleDateString(isAr ? 'ar-EG' : 'en-US')}</bdi>
                          </time>
                          <div className="flex items-center gap-2">
                            <span className="capitalize text-[9px] font-semibold text-muted-foreground">
                              {item.deliveryStatus || 'sent'}
                            </span>
                            {canDeleteSent && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteMutation.mutate(item._id);
                              }}
                              disabled={deleteMutation.isPending}
                              title={isAr ? 'حذف الإشعار' : 'Delete notification'}
                              className="p-1 rounded text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {showSent && notifications.length > 0 && (
                <div className="pt-3 border-t border-border/70 mt-auto">
                  <Link
                    href={`/${locale}/admin/notifications`}
                    onClick={() => setIsNotificationsOpen(false)}
                    className="w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-bold rounded-lg bg-primary/15 text-primary hover:bg-primary/25 transition-colors text-center"
                  >
                    <span>{isAr ? 'عرض وإدارة جميع الإشعارات' : 'View all notifications'}</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                </div>
              )}
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
