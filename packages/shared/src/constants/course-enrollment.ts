export const COURSE_ENROLLMENT_BLOCK_VALUES = {
  محجوب: 'unpaid',
  مفعل: 'paid',
  blocked: 'unpaid',
  active: 'paid',
  unpaid: 'unpaid',
  paid: 'paid',
} as const;

export interface CourseEnrollmentLimitDetails {
  currentCourseCount: number;
  proposedCourseCount: number;
  currentCreditHours: number;
  proposedCreditHours: number;
  maxCourses: number;
  maxCreditHours: number;
}

export interface CourseEnrollmentIssue {
  row: number;
  code: 'REGISTRATION_LIMIT_EXCEEDED' | 'VALIDATION_ERROR';
  message: string;
  limits?: CourseEnrollmentLimitDetails;
}

export interface CourseEnrollmentResult {
  courseId: string;
  courseCode: string;
  courseName: string;
  totalRows: number;
  enrolledCount: number;
  alreadyEnrolledCount: number;
  statusUpdatedCount?: number;
  skippedBlockedCount: number;
  overriddenCount?: number;
  errorCount: number;
  errors: string[];
  issues?: CourseEnrollmentIssue[];
}
