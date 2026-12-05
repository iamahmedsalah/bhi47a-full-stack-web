'use client';
import { useMemo } from "react";
import type { StudentFormValues } from '@/features/students/schema';

import React, { Suspense, useState } from 'react';
import dynamic from 'next/dynamic';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useParams, useSearchParams } from 'next/navigation';
import { Download, Plus, UploadCloud, Users, Loader2, BookOpenCheck, KeyRound, ArrowLeftRight } from 'lucide-react';
import { COURSE_LEVEL_VALUES, ENROLLMENT_STATUS_VALUES, PERMISSIONS, STUDENT_READ_PERMISSIONS } from '@student-portal/shared';
import { toast } from 'sonner';

import { getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/providers/auth-provider';
import { PermissionGuard } from '@/components/ui/permission-guard';
import { useTableState } from '@/hooks/use-table-state';
import {
  activateStudent,
  createStudent,
  deactivateStudent,
  exportStudentsStreamingExcel,
  getMustChangePasswordSummary,
  getStudent,
  getStudentAcademicEmail,
  listStudentComplaints,
  listStudentGrades,
  listStudents,
  studentKeys,
  toggleAllMustChangePassword,
  updateStudent,
} from '@/features/students/api';

const StudentFormDialog = dynamic(
  () =>
    import('@/features/students/components/student-form-dialog').then(
      (m) => m.StudentFormDialog,
    ),
  { ssr: false },
);

const StudentDetailDialog = dynamic(
  () =>
    import('@/features/students/components/student-detail-dialog').then(
      (m) => m.StudentDetailDialog,
    ),
  { ssr: false },
);

const ResetStudentPasswordDialog = dynamic(
  () =>
    import(
      '@/features/students/components/reset-student-password-dialog'
    ).then((m) => m.ResetStudentPasswordDialog),
  { ssr: false },
);

const DepartmentTransferDialog = dynamic(
  () =>
    import('@/features/students/components/department-transfer-dialog').then(
      (m) => m.DepartmentTransferDialog,
    ),
  { ssr: false },
);

const DataUploadDialog = dynamic(
  () =>
    import('@/components/ui/data-upload-dialog').then((m) => m.DataUploadDialog),
  { ssr: false },
);

import { StudentTable, type Student } from '@/features/students/components/student-table';
import { StudentTuitionManagement } from '@/features/students/components/student-tuition-management';
import { Button } from '@/components/ui/button';
import { CreditCard } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { LevelOneRegistrationDialog } from '@/features/registration/components/level-one-registration-dialog';
import { PasswordRequirementDialog } from '@/features/students/components/password-requirement-dialog';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageSkeletonLoader } from '@/components/ui/page-suspense-fallback';
import { AdminActionGroup, type AdminAction } from '@/components/admin/action-group';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageTitleBanner } from '@/components/ui/page-title-banner';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CustomDropdown } from '@/components/ui/custom-dropdown';

const initialForm = {
  fullName: '',
  studentCode: '',
  nationalId: '',
  academicEmail: '',
  department: '',
  level: '1',
  group: '',
  section: '',
  academicYear: '',
  semester: 'first',
  seatNumber: '',
  examRoom: '',
  examFloor: '',
  examBuilding: '',
  enrollmentStatus: 'active',
  mustChangePassword: false,
};

const studentImportColumns = [
  'studentCode',
  'fullName',
  'fullNameAr',
  'fullNameEn',
  'nationalId',
  'level',
  'department',
  'academicEmail',
  'academicYear',
  'semester',
  'group',
  'section',
  'seatNumber',
  'examRoom',
  'examFloor',
  'examBuilding',
  'mustChangePassword',
];

function StudentsPageContent() {
  const t = useTranslations('students');
  const tLevelOne = useTranslations('levelOneRegistration');
  const tAdmission = useTranslations('admissionWorkflow');
  const tCommon = useTranslations('common');
  const params = useParams();
  const locale = params.locale as string;
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const canExportStudents = user?.role === 'admin' || user?.permissions?.includes(PERMISSIONS.STUDENTS_EXPORT);

  const {
    page,
    limit,
    search,
    filters,
    selectedKeys,
    setSelectedKeys,
    setPage,
    setLimit,
    setSearch,
    setFilter: setTableFilter,
  } = useTableState({
    defaultFilters: {
      level: 'all',
      department: 'all',
      status: 'all',
      sortBy: 'createdAt',
      sortOrder: 'desc',
    },
    defaultPage: 1,
    defaultLimit: 20,
  });

  const level = filters.level;
  const department = filters.department || 'all';
  const status = filters.status;
  const sortBy = filters.sortBy;
  const sortOrder = filters.sortOrder;

  const setFilter = (key: string, value: string | number | undefined) => {
    if (key === 'search') setSearch(String(value ?? ''));
    else if (key === 'page') setPage(Number(value) || 1);
    else setTableFilter(key as keyof typeof filters, value !== undefined ? String(value) : undefined);
  };

  const isAdmin = user?.role === 'admin';
  const canRegisterLevelOne = isAdmin || (
    user?.role === 'staff' && user.permissions?.includes(PERMISSIONS.REGISTRATION_LEVEL_ONE_REGISTER)
  );
  const canWriteStudents = isAdmin || Boolean(user?.permissions?.includes('students.write'));
  const canManageGlobalPasswordRequirement = isAdmin || (
    Boolean(user?.permissions?.includes(PERMISSIONS.STUDENTS_RESET_PASSWORD)) &&
    Boolean(user?.permissions?.includes(PERMISSIONS.STUDENTS_READ_ALL))
  );
  const canUploadStudents = isAdmin || Boolean(user?.permissions?.includes('uploads.import'));
  const canViewSensitiveStudentData = Boolean(
    isAdmin || user?.permissions?.includes('students.view_national_id'),
  );
  const canManageTuition = isAdmin || user?.permissions?.includes(PERMISSIONS.TUITION_READ) === true;
  const canWriteTuition = isAdmin || user?.permissions?.includes(PERMISSIONS.TUITION_STATUS_MANAGE) === true;
  const canImportTuition = isAdmin || user?.permissions?.includes(PERMISSIONS.TUITION_STATUS_IMPORT) === true;

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isResetOpen, setIsResetOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isBulkDeactivateOpen, setIsBulkDeactivateOpen] = useState(false);
  const [isBulkDeactivating, setIsBulkDeactivating] = useState(false);
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [transferStudent, setTransferStudent] = useState<Student | null>(null);
  const [selectedProfileStudent, setProfileStudent] = useState<Student | null>(null);
  const [dismissedProfile, setDismissedProfile] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [, setForm] = useState(initialForm);
  const [formLoading, setFormLoading] = useState(false);
  const [isTogglingMustChange, setIsTogglingMustChange] = useState(false);

  const [isExporting, setIsExporting] = useState(false);
  const [isLevelOneRegistrationOpen, setIsLevelOneRegistrationOpen] = useState(false);
  const [isBulkMustChangeOpen, setIsBulkMustChangeOpen] = useState(false);
  const searchParams = useSearchParams();
  const searchTab = searchParams?.get('tab');
  const profileCode = searchParams?.get('profile') ?? '';
  const linkedProfile = useQuery({
    queryKey: ['student-record-link', profileCode],
    enabled: Boolean(profileCode && dismissedProfile !== profileCode),
    queryFn: async () => {
      const response = await listStudents({ page: 1, limit: 10, search: profileCode });
      return response.items.find((student) => student.studentCode === profileCode) ?? null;
    },
    staleTime: 30_000,
  });
  const profileStudent = selectedProfileStudent ?? (dismissedProfile !== profileCode ? linkedProfile.data : null) ?? null;
  const [activeTab, setActiveTabState] = useState<'students' | 'tuition'>(() => {
    if (searchTab === 'tuition' || searchTab === 'students') return searchTab;
    if (typeof window !== 'undefined') {
      try {
        const saved = sessionStorage.getItem('admin_students_active_tab');
        if (saved === 'tuition' || saved === 'students') return saved;
      } catch {}
    }
    return 'students';
  });

  const setActiveTab = (tab: 'students' | 'tuition') => {
    setActiveTabState(tab);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('admin_students_active_tab', tab);
        const url = new URL(window.location.href);
        url.searchParams.set('tab', tab);
        window.history.replaceState(null, '', url.toString());
      } catch {}
    }
  };

  const [previousTab, setPreviousTab] = useState(searchTab);
  if (previousTab !== searchTab) {
    setPreviousTab(searchTab);
    if (searchTab === 'students' || searchTab === 'tuition') setActiveTabState(searchTab);
  }
  React.useEffect(() => {
    if (searchTab === 'students' || searchTab === 'tuition') {
      try {
        sessionStorage.setItem('admin_students_active_tab', searchTab);
      } catch {}
    }
  }, [searchTab]);

  const studentsQuery = useQuery({
    queryKey: studentKeys.list({ page, limit, search, level, department, enrollmentStatus: status, sortBy, sortOrder: sortOrder as 'asc' | 'desc' }),
    queryFn: () => listStudents({
      page,
      limit,
      search: search.trim() || undefined,
      level: level !== 'all' ? level : undefined,
      department: department !== 'all' ? department : undefined,
      enrollmentStatus: status !== 'all' ? status : undefined,
      sortBy,
      sortOrder: sortOrder as 'asc' | 'desc'
    }),
  });

  const profileQuery = useQuery({
    queryKey: studentKeys.detail(profileStudent?._id),
    enabled: Boolean(profileStudent),
    queryFn: () => getStudent(profileStudent?._id ?? ''),
  });

  const profileGradesQuery = useQuery({
    queryKey: studentKeys.grades(profileStudent?.studentCode),
    enabled: Boolean(profileStudent?.studentCode),
    queryFn: async () => (await listStudentGrades(profileStudent?.studentCode ?? '')).items,
  });

  const profileComplaintsQuery = useQuery({
    queryKey: studentKeys.complaints(profileStudent?.studentCode),
    enabled: Boolean(profileStudent?.studentCode),
    queryFn: async () => (await listStudentComplaints(profileStudent?.studentCode ?? '')).items,
  });

  const profileEmailQuery = useQuery({
    queryKey: studentKeys.academicEmail(profileStudent?.studentCode),
    enabled: Boolean(profileStudent?.studentCode),
    queryFn: () => getStudentAcademicEmail(profileStudent?.studentCode ?? ''),
  });

  const students = useMemo(() => studentsQuery.data?.items ?? [], [studentsQuery.data?.items]);
  const total = studentsQuery.data?.total ?? 0;
  const totalPages = studentsQuery.data?.totalPages ?? 1;

  const [selectedStudentsMap, setSelectedStudentsMap] = React.useState<Map<string, Student>>(new Map());

  // Cache selected students across pagination and filter changes
  const [previousSelection, setPreviousSelection] = useState<unknown[] | null>(null);
  if (previousSelection === null || previousSelection.some((value, index) => !Object.is(value, [students, selectedKeys][index]))) {
    setPreviousSelection([students, selectedKeys]);
    (() => {
    if (selectedKeys.length === 0) {
      setSelectedStudentsMap(new Map());
      return;
    }

    setSelectedStudentsMap((prev) => {
      let changed = false;
      const next = new Map(prev);

      // Add currently loaded students if selected
      for (const st of students) {
        if (selectedKeys.includes(st._id) && !next.has(st._id)) {
          next.set(st._id, st);
          changed = true;
        }
      }

      // Evict students no longer selected
      for (const id of next.keys()) {
        if (!selectedKeys.includes(id)) {
          next.delete(id);
          changed = true;
        }
      }

      return changed ? next : prev;
    });

    })();
  }

  // Fetch any missing selected students from other pages
  React.useEffect(() => {
    if (selectedKeys.length === 0) return;
    const missingIds = selectedKeys.filter((id) => !selectedStudentsMap.has(id));
    if (missingIds.length === 0) return;

    let isMounted = true;
    Promise.all(missingIds.map((id) => getStudent(id).catch(() => null))).then((results) => {
      if (!isMounted) return;
      setSelectedStudentsMap((prev) => {
        const next = new Map(prev);
        let updated = false;
        for (const item of results) {
          if (item && selectedKeys.includes(item._id) && !next.has(item._id)) {
            next.set(item._id, item);
            updated = true;
          }
        }
        return updated ? next : prev;
      });
    });

    return () => {
      isMounted = false;
    };
  }, [selectedKeys, selectedStudentsMap]);

  const selectedStudentsList = React.useMemo(() => {
    return selectedKeys
      .map((id) => selectedStudentsMap.get(id) || students.find((s) => s._id === id))
      .filter((s): s is Student => Boolean(s));
  }, [selectedKeys, selectedStudentsMap, students]);

  const invalidateStudents = () => {
    void queryClient.invalidateQueries({ queryKey: ['students'] });
  };

  const mustChangeSummaryQuery = useQuery({
    queryKey: ['admin', 'students', 'must-change-summary'],
    queryFn: getMustChangePasswordSummary,
    enabled: canManageGlobalPasswordRequirement,
  });

  const handleToggleAllMustChange = async (targetState: boolean) => {
    setIsTogglingMustChange(true);
    const toastId = toast.loading(
      locale === 'ar'
        ? 'جاري تحديث حالة إعادة تعيين كلمة المرور لجميع الطلاب...'
        : 'Updating password reset requirement for all students...',
    );
    try {
      const res = await toggleAllMustChangePassword(targetState);
      toast.success(
        locale === 'ar'
          ? targetState
            ? `تم إلزام جميع الطلاب (${res.modifiedCount}) بتغيير كلمة المرور وفك الحظر بنجاح`
            : `تم إلغاء إلزام تغيير كلمة المرور لجميع الطلاب (${res.modifiedCount}) بنجاح`
          : targetState
            ? `Successfully enforced password change and unlocked accounts for ${res.modifiedCount} students`
            : `Successfully removed password change requirement for ${res.modifiedCount} students`,
        { id: toastId },
      );
      void queryClient.invalidateQueries({
        queryKey: ['admin', 'students', 'must-change-summary'],
      });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'students', 'must-change-codes'] });
      setIsBulkMustChangeOpen(false);
      invalidateStudents();
    } catch (err) {
      toast.error(
        getApiErrorMessage(
          err,
          locale === 'ar'
            ? 'فشل تحديث حالة إعادة تعيين كلمة المرور'
            : 'Failed to update password reset requirement',
        ),
        { id: toastId },
      );
    } finally {
      setIsTogglingMustChange(false);
    }
  };

  const handleAddSubmit = async (values: StudentFormValues) => {
    setFormLoading(true);
    try {
      await createStudent(values);
      setIsAddOpen(false);
      toast.success(locale === 'ar' ? 'تمت إضافة الطالب بنجاح' : 'Student added successfully');
      invalidateStudents();
    } catch (err: unknown) {
      toast.error(
        getApiErrorMessage(
          err,
          locale === 'ar' ? 'فشل إنشاء حساب الطالب' : 'Failed to create student',
        ),
      );
    } finally {
      setFormLoading(false);
    }
  };

  const handleEditSubmit = async (values: StudentFormValues) => {
    if (!selectedStudent) return;
    setFormLoading(true);
    try {
      await updateStudent(selectedStudent._id, values);
      setIsEditOpen(false);
      toast.success(locale === 'ar' ? 'تم تحديث بيانات الطالب بنجاح' : 'Student updated successfully');
      invalidateStudents();
    } catch (err: unknown) {
      toast.error(
        getApiErrorMessage(
          err,
          locale === 'ar' ? 'فشل تحديث بيانات الطالب' : 'Failed to update student',
        ),
      );
    } finally {
      setFormLoading(false);
    }
  };

  const isAr = locale === 'ar';
  const registryActions: AdminAction[] = [];

  if (canExportStudents) registryActions.push({
    id: 'export',
    label: isAr ? 'تصدير Excel' : 'Export Excel',
    icon: isExporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />,
    disabled: isExporting,
    onSelect: async () => {
      setIsExporting(true);
      try {
        await exportStudentsStreamingExcel({
          search: search || undefined,
          level: level !== 'all' ? level : undefined,
          enrollmentStatus: status !== 'all' ? status : undefined,
        });
        toast.success(isAr ? 'تم تصدير كشف الطلاب بصيغة Excel المعتمدة (.xlsx)' : 'Students registry exported successfully (.xlsx)');
      } catch (error: unknown) {
        toast.error((error instanceof Error && error.message) || (isAr ? 'فشل تصدير بيانات الطلاب' : 'Failed to export students'));
      } finally {
        setIsExporting(false);
      }
    },
  });
  if (canRegisterLevelOne) registryActions.push({
    id: 'level-one',
    label: tLevelOne('title'),
    icon: <BookOpenCheck className="size-4" />,
    onSelect: () => setIsLevelOneRegistrationOpen(true),
  });
  if (canWriteStudents) registryActions.push({
    id: 'transfer',
    label: isAr ? 'تحويل تخصص المستوى 3' : 'Transfer Specialization (Level 3)',
    icon: <ArrowLeftRight className="size-4" />,
    onSelect: () => {
      setTransferStudent(null);
      setIsTransferOpen(true);
    },
  });
  if (canManageGlobalPasswordRequirement) registryActions.push({
    id: 'password',
    label: isAr
      ? mustChangeSummaryQuery.data?.allEnabled ? 'إلغاء إلزام كلمة المرور' : 'إلزام تغيير كلمة المرور'
      : mustChangeSummaryQuery.data?.allEnabled ? 'Disable Forced Reset' : 'Force Password Reset',
    icon: isTogglingMustChange ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />,
    disabled: isTogglingMustChange || !mustChangeSummaryQuery.data || mustChangeSummaryQuery.isError,
    onSelect: () => setIsBulkMustChangeOpen(true),
    detail: mustChangeSummaryQuery.data && (
      <bdi className="rounded-squircle bg-secondary/80 px-1.5 py-0.5 font-mono text-xs">
        {mustChangeSummaryQuery.data.mustChangeCount}/{mustChangeSummaryQuery.data.totalStudents}
      </bdi>
    ),
  });

  const displayedTab = canManageTuition ? activeTab : 'students';

  return (
    <div className="animate-fade-in space-y-4 md:space-y-6 md:p-6">
      <PageTitleBanner title={t('title')} icon={<Users className="size-5" />} subtitle={t('subtitle')} />

      <Tabs
        dir={isAr ? 'rtl' : 'ltr'}
        value={displayedTab}
        onValueChange={(value) => setActiveTab(value === 'tuition' ? 'tuition' : 'students')}
      >
        {canManageTuition && (
          <TabsList data-admin-tab-strip="" aria-label={isAr ? 'إدارة الطلبة' : 'Student management'}>
            <TabsTrigger value="students">
              <Users aria-hidden="true" className="size-4" />
              {isAr ? 'الطلبة' : 'Students'}
            </TabsTrigger>
            <TabsTrigger value="tuition">
              <CreditCard aria-hidden="true" className="size-4" />
              {isAr ? 'المصروفات' : 'Tuition'}
            </TabsTrigger>
          </TabsList>
        )}
        <TabsContent
          value={displayedTab}
          className="mt-3 min-w-0"
          {...(!canManageTuition ? { role: undefined, 'aria-labelledby': undefined, tabIndex: undefined } : {})}
        >
          {canManageTuition && activeTab === 'tuition' ? (
            <StudentTuitionManagement
              locale={locale}
              canWrite={canWriteTuition}
              canImport={canImportTuition}
            />
          ) : (
            <div className="min-w-0 space-y-4">
                {(canWriteStudents || canUploadStudents || registryActions.length > 0) && (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  {canWriteStudents && (
                    <Button
                      type="button"
                      onClick={() => {
                        setSelectedStudent(null);
                        setForm(initialForm);
                        setIsAddOpen(true);
                      }}
                      className="flex-1 gap-2 md:flex-none"
                    >
                      <Plus aria-hidden="true" className="size-4" />
                      {t('addStudent')}
                    </Button>
                  )}
                  {canUploadStudents && (
                    <Button
                      type="button"
                      variant="outline"
                      aria-label={isAr ? 'رفع الطلاب' : 'Upload Students'}
                      onClick={() => setIsUploadOpen(true)}
                      className="max-md:w-11 max-md:px-0"
                    >
                      <UploadCloud aria-hidden="true" className="size-4" />
                      <span className="hidden md:inline">{isAr ? 'رفع الطلاب' : 'Upload Students'}</span>
                    </Button>
                  )}
                  <AdminActionGroup actions={registryActions} rtl={isAr} />
                </div>
              )}
              <FilterBar
                compact
                search={search}
                onSearchChange={(val) => setFilter('search', val)}
                searchPlaceholder={t('searchPlaceholder')}
              >
                <Select
                  value={level}
                  onValueChange={(val) => setFilter('level', val)}
                >
                  <SelectTrigger className="w-full border-border bg-secondary/50 lg:w-42.5">
                    <SelectValue placeholder={t('level')} />
                  </SelectTrigger>
                  <SelectContent className="border-border bg-card">
                    <SelectItem value="all">
                      {t('level')}: {tCommon('all')}
                    </SelectItem>
                    {COURSE_LEVEL_VALUES.map((lvl) => (
                      <SelectItem key={lvl} value={lvl}>
                        {locale === 'ar' ? `المستوى ${lvl}` : `Level ${lvl}`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select
                  value={department}
                  onValueChange={(val) => setFilter('department', val)}
                >
                  <SelectTrigger className="w-full border-border bg-secondary/50 lg:w-47.5">
                    <SelectValue
                      placeholder={
                        locale === 'ar' ? 'القسم / الشعبة' : 'Department'
                      }
                    />
                  </SelectTrigger>
                  <SelectContent className="border-border bg-card">
                    <SelectItem value="all">
                      {locale === 'ar' ? 'القسم: الكل' : 'Department: All'}
                    </SelectItem>
                    <SelectItem value="GENERAL">
                      {locale === 'ar'
                        ? 'شعبة عامة'
                        : 'General Division'}
                    </SelectItem>
                    <SelectItem value="BIS">
                      {locale === 'ar'
                        ? 'نظم معلومات الأعمال'
                        : 'Business Information Systems'}
                    </SelectItem>
                    <SelectItem value="ACCOUNTING">
                      {locale === 'ar'
                        ? 'المحاسبة والمراجعة'
                        : 'Accounting and Auditing'}
                    </SelectItem>
                  </SelectContent>
                </Select>

                <Select
                  value={status}
                  onValueChange={(val) => setFilter('status', val)}
                >
                  <SelectTrigger className="w-full border-border bg-secondary/50 lg:w-42.5">
                    <SelectValue placeholder={t('status')} />
                  </SelectTrigger>
                  <SelectContent className="border-border bg-card">
                    <SelectItem value="all">
                      {t('status')}: {tCommon('all')}
                    </SelectItem>
                    {ENROLLMENT_STATUS_VALUES.map((st) => (
                      <SelectItem key={st} value={st}>
                        {t(`status_${st}`)}
                      </SelectItem>
                    ))}
                    <SelectItem value="official">{tAdmission('lifecycle.official')}</SelectItem>
                    <SelectItem value="provisional">{tAdmission('lifecycle.provisional')}</SelectItem>
                    <SelectItem value="unverified">{tAdmission('lifecycle.unverified')}</SelectItem>
                    {(user?.role === 'admin' || user?.permissions?.includes(PERMISSIONS.ADMISSIONS_ARCHIVE_READ)) && <SelectItem value="ministry-archived">{tAdmission('lifecycle.queue.archive')}</SelectItem>}
                  </SelectContent>
                </Select>

                <Select
                  value={`${sortBy || 'createdAt'}:${sortOrder || 'desc'}`}
                  onValueChange={(val) => {
                    const [f, o] = val.split(':');
                    setTableFilter('sortBy', f);
                    setTableFilter('sortOrder', o);
                  }}
                >
                  <SelectTrigger className="w-full border-border bg-secondary/50 lg:w-47.5">
                    <SelectValue placeholder={locale === 'ar' ? 'الترتيب' : 'Sort by'} />
                  </SelectTrigger>
                  <SelectContent className="border-border bg-card">
                    <SelectItem value="studentCode:asc">
                      {locale === 'ar' ? 'كود الطالب (تصاعدي 1-9)' : 'Student Code (Asc 1-9)'}
                    </SelectItem>
                    <SelectItem value="studentCode:desc">
                      {locale === 'ar' ? 'كود الطالب (تنازلي 9-1)' : 'Student Code (Desc 9-1)'}
                    </SelectItem>
                    <SelectItem value="fullName:asc">
                      {locale === 'ar' ? 'اسم الطالب (أ - ي)' : 'Student Name (A - Z)'}
                    </SelectItem>
                    <SelectItem value="fullName:desc">
                      {locale === 'ar' ? 'اسم الطالب (ي - أ)' : 'Student Name (Z - A)'}
                    </SelectItem>
                    <SelectItem value="createdAt:desc">
                      {locale === 'ar' ? 'تاريخ الإضافة (الأحدث أولاً)' : 'Date Added (Newest)'}
                    </SelectItem>
                    <SelectItem value="createdAt:asc">
                      {locale === 'ar' ? 'تاريخ الإضافة (الأقدم أولاً)' : 'Date Added (Oldest)'}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </FilterBar>

              <StudentTable
                students={students}
                isLoading={studentsQuery.isLoading}
                isError={studentsQuery.isError}
                error={studentsQuery.error}
                locale={locale}
                canViewSensitiveStudentData={canViewSensitiveStudentData}
                selectedKeys={selectedKeys}
                onSelectedKeysChange={setSelectedKeys}
                sortBy={sortBy}
                sortOrder={sortOrder as 'asc' | 'desc'}
                onSortChange={(field, order) => {
                  setTableFilter('sortBy', field);
                  setTableFilter('sortOrder', order);
                }}
                onViewStudent={(st) => setProfileStudent(st)}
                onEditStudent={(st) => {
                  setSelectedStudent(st);
                  setIsEditOpen(true);
                }}
                onResetPassword={(st) => {
                  setSelectedStudent(st);
                  setIsResetOpen(true);
                }}
                onTransferDepartment={(st) => {
                  setTransferStudent(st);
                  setIsTransferOpen(true);
                }}
                onBulkTransferDepartment={() => {
                  setTransferStudent(null);
                  setIsTransferOpen(true);
                }}
                onActivateStudent={async (st) => {
                  await activateStudent(st._id);
                  invalidateStudents();
                }}
                onDeactivateStudent={async (ids) => {
                  await Promise.all(ids.map((id) => deactivateStudent(id)));
                  invalidateStudents();
                }}
                onBulkEdit={() => {
                  if (selectedKeys.length === 1) {
                    const found = selectedStudentsMap.get(selectedKeys[0]) || students.find((s) => s._id === selectedKeys[0]);
                    if (found) {
                      setSelectedStudent(found);
                      setIsEditOpen(true);
                    }
                  }
                }}
                onOpenBulkDeactivate={() => setIsBulkDeactivateOpen(true)}
                onRetry={() => studentsQuery.refetch()}
                t={t}
                tCommon={tCommon}
              />

              {/* Pagination Bar */}
              <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card/70 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-xs text-muted-foreground">
                    {locale === 'ar'
                      ? `عرض ${total === 0 ? 0 : (page - 1) * limit + 1} - ${Math.min(page * limit, total)} من إجمالي ${total} طالب`
                      : `Showing ${total === 0 ? 0 : (page - 1) * limit + 1} - ${Math.min(page * limit, total)} of ${total} students`}
                  </span>
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span>{locale === 'ar' ? 'لكل صفحة:' : 'Per page:'}</span>
                    <CustomDropdown
                      ariaLabel={
                        locale === 'ar'
                          ? 'عدد العناصر لكل صفحة'
                          : 'Items per page'
                      }
                      value={String(limit)}
                      onValueChange={(val) => {
                        setLimit(Number(val));
                      }}
                      options={[
                        { value: '10', label: '10' },
                        { value: '20', label: '20' },
                        { value: '50', label: '50' },
                        { value: '100', label: '100' },
                      ]}
                      className="w-18 h-8 text-xs py-1"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-center">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setFilter('page', Math.max(1, page - 1))}
                    disabled={page <= 1 || studentsQuery.isLoading}
                    className="cursor-pointer text-xs"
                  >
                    {tCommon('previous')}
                  </Button>
                  <span className="font-mono text-xs text-muted-foreground px-2">
                    {locale === 'ar'
                      ? `الصفحة ${page} من ${totalPages}`
                      : `Page ${page} of ${totalPages}`}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setFilter('page', Math.min(totalPages, page + 1))
                    }
                    disabled={page >= totalPages || studentsQuery.isLoading}
                    className="cursor-pointer text-xs"
                  >
                    {tCommon('next')}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>

      <StudentFormDialog
        open={isAddOpen}
        onOpenChange={setIsAddOpen}
        isEditing={false}
        onSubmit={handleAddSubmit}
        isSubmitting={formLoading}
        locale={locale}
      />
      <StudentFormDialog
        open={isEditOpen}
        onOpenChange={setIsEditOpen}
        isEditing={true}
        onSubmit={handleEditSubmit}
        isSubmitting={formLoading}
        locale={locale}
        defaultValues={
          selectedStudent
            ? {
                fullName: selectedStudent.fullName,
                fullNameAr: selectedStudent.fullNameAr,
                fullNameEn: selectedStudent.fullNameEn,
                studentCode: selectedStudent.studentCode,
                nationalId: selectedStudent.nationalId,
                phone:
                  selectedStudent.phone ||
                  (typeof selectedStudent.userId === 'object'
                    ? selectedStudent.userId?.phone
                    : undefined),
                academicEmail: selectedStudent.academicEmail,
                department: selectedStudent.department,
                level: selectedStudent.level,
                group: selectedStudent.group,
                section: selectedStudent.section,
                academicYear: selectedStudent.academicYear,
                semester: selectedStudent.semester,
                seatNumber: selectedStudent.seatNumber,
                examRoom: selectedStudent.examRoom,
                examFloor: selectedStudent.examFloor,
                examBuilding: selectedStudent.examBuilding,
                enrollmentStatus: selectedStudent.enrollmentStatus,
              }
            : undefined
        }
      />

      <DataUploadDialog open={isUploadOpen} onOpenChange={setIsUploadOpen} title={locale === 'ar' ? 'رفع ملف بيانات الطلاب' : 'Bulk Upload Students'} description={locale === 'ar' ? 'قم برفع ملف بصيغة XLSX أو XLS أو CSV لاستيراد بيانات الطلاب.' : 'Upload XLSX, XLS or CSV to import students.'} uploadType="students" expectedColumns={studentImportColumns} onSuccess={() => invalidateStudents()} />
      <StudentDetailDialog open={Boolean(profileStudent)} onOpenChange={(open) => { if (!open) { setProfileStudent(null); setDismissedProfile(profileCode); } }} student={profileQuery.data ?? profileStudent} grades={profileGradesQuery.data ?? []} complaints={profileComplaintsQuery.data ?? []} academicEmail={profileEmailQuery.data} isLoading={profileQuery.isLoading} gradesLoading={profileGradesQuery.isLoading} complaintsLoading={profileComplaintsQuery.isLoading} locale={locale} canViewSensitiveStudentData={canViewSensitiveStudentData} />
      <ResetStudentPasswordDialog
        open={isResetOpen}
        onOpenChange={(open) => {
          setIsResetOpen(open);
          if (!open) setSelectedStudent(null);
        }}
        student={selectedStudent}
        onSuccess={() => invalidateStudents()}
        locale={locale}
      />
      <DepartmentTransferDialog
        open={isTransferOpen}
        onOpenChange={(open) => {
          setIsTransferOpen(open);
          if (!open) setTransferStudent(null);
        }}
        student={transferStudent}
        selectedStudents={selectedStudentsList}
        selectedKeys={selectedKeys}
        onSuccess={() => {
          setSelectedKeys([]);
          setSelectedStudentsMap(new Map());
          invalidateStudents();
        }}
        locale={locale}
      />
      <ConfirmDialog
        dir={locale === 'ar' ? 'rtl' : 'ltr'}
        open={isBulkDeactivateOpen}
        onOpenChange={setIsBulkDeactivateOpen}
        title={t('deactivate')}
        description={
          locale === 'ar'
            ? `هل أنت متأكد من تعطيل حسابات ${selectedKeys.length} طالب محدد؟ ستصبح حالتهم غير نشط مع الاحتفاظ بملفاتهم وسجلاتهم الأكاديمية، ويمكن إعادة تفعيلهم.`
            : `Deactivate ${selectedKeys.length} selected accounts? Their status will become inactive. Their profiles and academic records will be retained, and they can be reactivated.`
        }
        confirmLabel={t('deactivate')}
        cancelLabel={tCommon('cancel')}
        disabled={isBulkDeactivating}
        onConfirm={async () => {
          if (isBulkDeactivating) return;
          setIsBulkDeactivating(true);
          const failed: string[] = [];
          try {
            for (const id of selectedKeys) {
              try {
                await deactivateStudent(id);
              } catch {
                failed.push(id);
              }
            }
            setSelectedKeys(failed);
            setSelectedStudentsMap((previous) => new Map(
              [...previous].filter(([id]) => failed.includes(id)),
            ));
            setIsBulkDeactivateOpen(false);
            invalidateStudents();
            if (failed.length) {
              toast.error(locale === 'ar'
                ? `تعذر تعطيل ${failed.length} حساب؛ ظلوا محددين لإعادة المحاولة.`
                : `${failed.length} accounts could not be deactivated and remain selected.`);
            } else {
              toast.success(locale === 'ar'
                ? 'تم تعطيل الحسابات مع الاحتفاظ ببيانات الطلاب'
                : 'Accounts deactivated; student records retained');
            }
          } finally {
            setIsBulkDeactivating(false);
          }
        }}
      />

      {canRegisterLevelOne && isLevelOneRegistrationOpen && (
        <LevelOneRegistrationDialog
          initialStudents={selectedStudentsList}
          onClose={() => setIsLevelOneRegistrationOpen(false)}
          onRegistered={() => {
            invalidateStudents();
            void queryClient.invalidateQueries({ queryKey: ['advising', 'registrations'] });
            void queryClient.invalidateQueries({ queryKey: ['advising', 'roster'] });
          }}
        />
      )}

      {isBulkMustChangeOpen && mustChangeSummaryQuery.data && <PasswordRequirementDialog
        summary={mustChangeSummaryQuery.data}
        isAr={locale === 'ar'}
        busy={isTogglingMustChange}
        onClose={() => setIsBulkMustChangeOpen(false)}
        onSave={handleToggleAllMustChange}
      />}
    </div>
  );
}

export default function StudentsPage() {
  return (
    <Suspense fallback={<PageSkeletonLoader />}>
      <PermissionGuard permissions={STUDENT_READ_PERMISSIONS} anyOf>
        <StudentsPageContent />
      </PermissionGuard>
    </Suspense>
  );
}
