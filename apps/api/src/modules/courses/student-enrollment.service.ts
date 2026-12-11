import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { createHash } from 'node:crypto';
import { PERMISSIONS, normalizeDepartment } from '@student-portal/shared';
import type { AuthenticatedUser } from '../auth/types/authenticated-request';
import { Course, type CourseDocument } from './schemas/course.schema';
import {
  StudentProfile,
  type StudentProfileDocument,
} from '../students/schemas/student-profile.schema';
import {
  CourseRegistration,
  type CourseRegistrationDocument,
} from '../registrations/schemas/course-registration.schema';
import { CoursesService } from './courses.service';
import { CacheService } from '../../core/cache/cache.service';
import { normalizeSearchTerm } from '../../common/utils/search.util';
import { isConsecutiveAcademicYear } from '../registrations/utils/academic-year.util';
import { controlRegistrations } from '../registrations/utils/control-withdrawal.util';
import type { ControlWithdrawalRequest } from '../registrations/schemas/course-registration.schema';
import type { Grade } from '../grades/schemas/grade.schema';
import { courseCurriculumFilter } from './utils/course-filter.util';
import { courseForDepartment } from './utils/course-curriculum.util';
import { isCourseOfferedForTerm } from '../registrations/utils/term-availability.util';
import { RegistrationsService } from '../registrations/registrations.service';
import type {
  StudentEnrollmentBatchDto,
  StudentEnrollmentCourseQueryDto,
  StudentEnrollmentMutationDto,
  StudentEnrollmentTermDto,
} from './dto/student-enrollment.dto';

const studentFields =
  'userId studentCode fullName fullNameAr fullNameEn level department academicYear semester enrollmentStatus';
const courseFields =
  '_id code name nameAr nameEn level academicLevel department curricula semester offeredTerms type creditHours isActive';
const fault = (code: string) => ({ code, message: code });
const studentView = (
  student: Pick<
    StudentProfile,
    | 'userId'
    | 'studentCode'
    | 'fullName'
    | 'fullNameAr'
    | 'fullNameEn'
    | 'level'
    | 'department'
    | 'academicYear'
    | 'semester'
    | 'enrollmentStatus'
  >,
) => ({
  userId: student.userId.toHexString(),
  studentCode: student.studentCode,
  fullName: student.fullName,
  fullNameAr: student.fullNameAr,
  fullNameEn: student.fullNameEn,
  level: student.level,
  department: student.department,
  academicYear: student.academicYear,
  semester: student.semester,
  enrollmentStatus: student.enrollmentStatus,
});
const courseView = (
  course: Pick<
    Course,
    | 'code'
    | 'name'
    | 'nameAr'
    | 'nameEn'
    | 'level'
    | 'department'
    | 'creditHours'
    | 'isActive'
  > & { _id: Types.ObjectId },
) => ({
  _id: course._id.toHexString(),
  code: course.code,
  name: course.name,
  nameAr: course.nameAr,
  nameEn: course.nameEn,
  level: course.level,
  department: normalizeDepartment(course.department),
  creditHours: course.creditHours,
  isActive: course.isActive,
});
type RegistrationSnapshot = {
  _id?: Types.ObjectId;
  courses: string[];
  totalCreditHours: number;
  status: string;
  lastEditedAt?: Date;
  controlWithdrawals?: ControlWithdrawalRequest[];
};
const version = (registration: RegistrationSnapshot | null) =>
  createHash('sha256')
    .update(
      JSON.stringify(
        registration
          ? [
              registration._id?.toHexString(),
              registration.courses,
              registration.totalCreditHours,
              registration.status,
              registration.lastEditedAt,
            ]
          : null,
      ),
    )
    .digest('hex');

@Injectable()
export class StudentEnrollmentService {
  private readonly logger = new Logger(StudentEnrollmentService.name);
  constructor(
    @InjectModel(StudentProfile.name)
    private readonly profiles: Model<StudentProfileDocument>,
    @InjectModel(Course.name) private readonly courses: Model<CourseDocument>,
    @InjectModel(CourseRegistration.name)
    private readonly registrations: Model<CourseRegistrationDocument>,
    private readonly enrollment: CoursesService,
    private readonly cache: CacheService,
    private readonly registrationRules: RegistrationsService,
  ) {}

  private term(query: StudentEnrollmentTermDto) {
    if (!isConsecutiveAcademicYear(query.academicYear))
      throw new BadRequestException(fault('ADMIN_ENROLLMENT_YEAR'));
    return { academicYear: query.academicYear, semester: query.semester };
  }
  private async student(studentId: string) {
    const student = await this.profiles
      .findOne({ userId: new Types.ObjectId(studentId) })
      .select(studentFields)
      .lean();
    if (!student)
      throw new NotFoundException(fault('ADMIN_ENROLLMENT_STUDENT'));
    return studentView(student);
  }
  private registration(studentId: string, query: StudentEnrollmentTermDto) {
    return this.registrations
      .findOne({
        studentId: new Types.ObjectId(studentId),
        ...this.term(query),
      })
      .select(
        'courses totalCreditHours status source lastEditedAt +controlWithdrawals',
      )
      .lean();
  }
  private authorize(actor: AuthenticatedUser) {
    if (
      actor.role !== 'admin' &&
      (actor.role !== 'staff' ||
        !actor.permissions?.includes(
          PERMISSIONS.COURSES_STUDENT_ENROLLMENT_MANAGE,
        ))
    )
      throw new ForbiddenException();
  }
  private checkVersion(
    registration: RegistrationSnapshot | null,
    expected: string,
  ) {
    if (version(registration) !== expected)
      throw new ConflictException(fault('ADMIN_ENROLLMENT_STALE'));
    if (registration && registration.status !== 'approved')
      throw new ConflictException(fault('ADMIN_ENROLLMENT_PENDING'));
  }
  private async invalidate(includeGrades = false) {
    const results = await Promise.allSettled(
      [
        'courses:*',
        'registrations:*',
        'control:*',
        ...(includeGrades ? ['grades:*'] : []),
      ].map((pattern) => this.cache.delPattern(pattern)),
    );
    if (results.some((result) => result.status === 'rejected'))
      this.logger.warn(
        'Registration saved; some cache invalidations could not be completed',
      );
  }
  async searchStudents(search: string) {
    const trimmed = search.trim();
    if (trimmed.length < 2) return { items: [], hasMore: false };
    const escaped = normalizeSearchTerm(trimmed);
    const docs = await this.profiles
      .find({
        $or: [
          { studentCode: new RegExp(`^${escaped}`, 'i') },
          { fullName: new RegExp(escaped, 'i') },
          { fullNameAr: new RegExp(escaped, 'i') },
          { fullNameEn: new RegExp(escaped, 'i') },
        ],
      })
      .select(studentFields)
      .sort({ studentCode: 1 })
      .limit(21)
      .lean();
    return {
      items: docs.slice(0, 20).map(studentView),
      hasMore: docs.length > 20,
    };
  }
  async detail(studentId: string, query: StudentEnrollmentTermDto) {
    const [student, registration] = await Promise.all([
      this.student(studentId),
      this.registration(studentId, query),
    ]);
    const codes = registration?.courses ?? [];
    if (codes.length > 200)
      throw new BadRequestException(fault('ADMIN_ENROLLMENT_TOO_LARGE'));
    const courses = codes.length
      ? await this.courses
          .find({
            code: {
              $in: codes.map(
                (code) => new RegExp(`^${normalizeSearchTerm(code)}$`, 'i'),
              ),
            },
          })
          .select(courseFields)
          .limit(200)
          .lean()
      : [];
    const byCode = new Map(
      courses.map((course) => [course.code.toUpperCase(), course]),
    );
    const withdrawalRequests = (registration?.controlWithdrawals ?? []).filter(
      (request) => request.state !== 'rejected',
    );
    const marks = withdrawalRequests.some(
      (request) => request.state === 'pending',
    )
      ? await this.registrations.db
          .db!.collection<Grade>(
            this.registrations.db.models.Grade?.collection.name ?? 'grades',
          )
          .find({
            studentId: new Types.ObjectId(studentId),
            ...this.term(query),
            courseId: {
              $in: withdrawalRequests.map((request) => request.courseId),
            },
            examType: { $in: ['coursework', 'midterm', 'final'] },
            cleared: { $ne: true },
          })
          .toArray()
      : [];
    return {
      student,
      academicYear: query.academicYear,
      semester: query.semester,
      version: version(registration),
      status: registration?.status ?? null,
      totalCreditHours: registration?.totalCreditHours ?? 0,
      withdrawalRequests: withdrawalRequests.map((request) => {
        const current = marks.filter((mark) =>
          mark.courseId.equals(request.courseId),
        );
        return {
          id: request.operationId,
          courseCode: request.courseCode,
          courseName: request.courseName,
          creditHours: request.creditHours,
          state: request.state,
          kind: request.kind ?? 'standard',
          reason: request.reason,
          marks: current.map((mark) => ({
            component: mark.examType,
            score: mark.grade,
            status: mark.status,
          })),
          markVersion: withdrawalMarkVersion(current),
        };
      }),
      courses: codes.map((code) => {
        const course = byCode.get(code.toUpperCase());
        return course
          ? { ...courseView(course), code, missing: false }
          : { code, missing: true };
      }),
    };
  }
  async availableCourses(
    studentId: string,
    query: StudentEnrollmentCourseQueryDto,
  ) {
    const [student, registration] = await Promise.all([
      this.student(studentId),
      this.registration(studentId, query),
    ]);
    const search = normalizeSearchTerm(query.search ?? '');
    const studentDepartment = normalizeDepartment(student.department);
    if (
      query.department &&
      query.department !== 'GENERAL' &&
      query.department !== studentDepartment
    ) {
      return { items: [], hasMore: false };
    }
    const items = await this.courses
      .find({
        $and: [
          { isActive: true },
          courseCurriculumFilter(
            {
              department: query.department ?? studentDepartment ?? undefined,
              academicLevel: query.level,
              semester: query.semester,
            },
            { includeGeneral: !query.department },
          ),
          ...(query.department === 'GENERAL' &&
          studentDepartment &&
          studentDepartment !== 'GENERAL'
            ? [
                {
                  curricula: {
                    $not: { $elemMatch: { department: studentDepartment } },
                  },
                },
              ]
            : []),
          ...(search
            ? [
                {
                  $or: ['code', 'name', 'nameAr', 'nameEn'].map((key) => ({
                    [key]: new RegExp(search, 'i'),
                  })),
                },
              ]
            : []),
          {
            code: {
              $nin: (registration?.courses ?? []).flatMap((code) => [
                code,
                code.toUpperCase(),
                code.toLowerCase(),
              ]),
            },
          },
        ],
      })
      .select(courseFields)
      .sort({ code: 1 })
      .limit(31)
      .lean();
    return {
      items: items
        .slice(0, 30)
        .map((course) =>
          courseView(courseForDepartment(course, student.department) ?? course),
        ),
      hasMore: items.length > 30,
    };
  }
  async add(
    actor: AuthenticatedUser,
    studentId: string,
    dto: StudentEnrollmentMutationDto,
  ) {
    this.authorize(actor);
    const [student, registration, course] = await Promise.all([
      this.student(studentId),
      this.registration(studentId, dto),
      this.courses.findById(dto.courseId).select('isActive').lean(),
    ]);
    this.checkVersion(registration, dto.expectedVersion);
    if (!course?.isActive)
      throw new NotFoundException(fault('ADMIN_ENROLLMENT_COURSE'));
    if (student.enrollmentStatus !== 'active')
      throw new BadRequestException(fault('ADMIN_ENROLLMENT_INACTIVE'));
    const result = await this.enrollment.enrollStudentsBatch(
      dto.courseId,
      [{ studentCode: student.studentCode }],
      {
        ...this.term(dto),
        requireApprovedRegistration: true,
        actor: { _id: actor._id, role: actor.role },
      },
    );
    if (result.errorCount)
      throw new BadRequestException({
        code: 'ADMIN_ENROLLMENT_RULE_FAILED',
        message: result.errors[0],
      });
    await this.invalidate();
    return {
      enrolled: result.enrolledCount,
      alreadyEnrolled: result.alreadyEnrolledCount,
    };
  }
  async addBatch(
    actor: AuthenticatedUser,
    studentId: string,
    dto: StudentEnrollmentBatchDto,
  ) {
    this.authorize(actor);
    const term = this.term(dto);
    const [student, registration, courses] = await Promise.all([
      this.student(studentId),
      this.registration(studentId, dto),
      this.courses.find({ _id: { $in: dto.courseIds }, isActive: true }).lean(),
    ]);
    this.checkVersion(registration, dto.expectedVersion);
    if (student.enrollmentStatus !== 'active')
      throw new BadRequestException(fault('ADMIN_ENROLLMENT_INACTIVE'));
    const byId = new Map(courses.map((course) => [String(course._id), course]));
    const existing = registration?.courses ?? [];
    const codes = new Set(existing.map((code) => code.toUpperCase()));
    const selected = dto.courseIds.map((id) => {
      const course = byId.get(id.toLowerCase());
      if (!course)
        throw new NotFoundException(fault('ADMIN_ENROLLMENT_COURSE'));
      const scoped = courseForDepartment(course, student.department);
      if (!scoped || !isCourseOfferedForTerm(scoped, term.semester))
        throw new BadRequestException({
          code: 'ADMIN_ENROLLMENT_RULE_FAILED',
          message: `${course.code} — المقرر غير متاح لقسم الطالب في هذا الفصل / Course is not offered for this student's department and term`,
        });
      const code = scoped.code.toUpperCase();
      if (codes.has(code))
        throw new ConflictException(fault('ADMIN_ENROLLMENT_STALE'));
      codes.add(code);
      return { course: scoped, code, hours: scoped.creditHours || 3 };
    });
    const context =
      await this.registrationRules.prepareAdministrativeEnrollment(
        [studentId],
        [...codes],
      );
    let projectedCodes = [...existing];
    const existingHours = registration?.totalCreditHours ?? 0;
    let projectedHours = existingHours;
    for (const { course, code, hours } of selected) {
      try {
        await this.registrationRules.assertAdministrativeCourseAddition(
          studentId,
          course,
          projectedCodes,
          term.semester,
          false,
          context,
          { requirePrerequisites: true, existingCreditHours: projectedHours },
        );
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        throw new BadRequestException({
          code: 'ADMIN_ENROLLMENT_RULE_FAILED',
          message: `${code} — ${error.message}`,
        });
      }
      projectedCodes = [...projectedCodes, code];
      projectedHours += hours;
    }

    const at = new Date();
    const actorId = new Types.ObjectId(actor._id);
    const addedCodes = selected.map(({ code }) => code);
    const hours = projectedHours - existingHours;
    const changes = addedCodes.map((courseCode) => ({
      action: 'add' as const,
      courseCode,
      actorId,
      at,
    }));
    if (registration) {
      const result = await this.registrations.updateOne(
        {
          _id: registration._id,
          status: 'approved',
          courses: existing,
          totalCreditHours: registration.totalCreditHours,
          lastEditedAt: registration.lastEditedAt ?? null,
        },
        {
          $set: {
            courses: projectedCodes,
            lastEditedBy: actorId,
            lastEditedAt: at,
          },
          $inc: { totalCreditHours: hours, editCount: 1 },
          $push: { administrativeChanges: { $each: changes } },
        },
      );
      if (result.matchedCount !== 1)
        throw new ConflictException(fault('ADMIN_ENROLLMENT_STALE'));
    } else {
      try {
        await this.registrations.create({
          studentId: new Types.ObjectId(studentId),
          ...term,
          courses: addedCodes,
          status: 'approved',
          source: 'system',
          totalCreditHours: hours,
          approvedAt: at,
          lastEditedBy: actorId,
          lastEditedAt: at,
          administrativeChanges: changes,
        });
      } catch (error) {
        if ((error as { code?: number }).code === 11000)
          throw new ConflictException(fault('ADMIN_ENROLLMENT_STALE'));
        throw error;
      }
    }
    await this.invalidate();
    return { enrolled: addedCodes.length };
  }
  async withdraw(
    actor: AuthenticatedUser,
    studentId: string,
    dto: StudentEnrollmentMutationDto,
  ) {
    this.authorize(actor);
    await this.student(studentId);
    const registration = await this.registration(studentId, dto);
    this.checkVersion(registration, dto.expectedVersion);
    const course = await this.courses
      .findById(dto.courseId)
      .select('code creditHours')
      .lean();
    if (!course || !registration)
      throw new NotFoundException(fault('ADMIN_ENROLLMENT_COURSE'));
    if (
      registration.controlWithdrawals?.some(
        (request) =>
          request.courseId.toString() === dto.courseId &&
          request.state === 'pending',
      )
    )
      throw new ConflictException(fault('CONTROL_WITHDRAWAL_PENDING'));
    const remaining = registration.courses.filter(
      (code) => code.toUpperCase() !== course.code.toUpperCase(),
    );
    if (remaining.length === registration.courses.length)
      throw new ConflictException(fault('ADMIN_ENROLLMENT_STALE'));
    const result = await this.registrations.updateOne(
      {
        _id: registration._id,
        courses: registration.courses,
        status: 'approved',
        totalCreditHours: registration.totalCreditHours,
      },
      {
        $set: {
          courses: remaining,
          totalCreditHours: Math.max(
            0,
            registration.totalCreditHours - (course.creditHours || 3),
          ),
          lastEditedBy: new Types.ObjectId(actor._id),
          lastEditedAt: new Date(),
        },
        $inc: { editCount: 1 },
        $push: {
          administrativeChanges: {
            action: 'withdraw',
            courseCode: course.code,
            actorId: new Types.ObjectId(actor._id),
            at: new Date(),
          },
        },
      },
    );
    if (result.matchedCount !== 1)
      throw new ConflictException(fault('ADMIN_ENROLLMENT_STALE'));
    await this.invalidate();
    return { withdrawn: true };
  }

  async decideWithdrawal(
    actor: AuthenticatedUser,
    studentId: string,
    requestId: string,
    dto: StudentEnrollmentTermDto & {
      expectedVersion: string;
      markVersion: string;
      decision: 'approve' | 'reject';
    },
  ) {
    this.authorize(actor);
    const term = this.term(dto);
    const id = new Types.ObjectId(studentId);
    const connection = this.registrations.db;
    const db = connection.db!;
    const registrations = controlRegistrations(connection);
    const session = await connection.startSession();
    try {
      await session.withTransaction(async () => {
        const registration = await registrations.findOne(
          { studentId: id, ...term },
          { session },
        );
        const request = registration?.controlWithdrawals?.find(
          (item) => item.operationId === requestId,
        );
        if (!registration || !request)
          throw new NotFoundException(fault('CONTROL_WITHDRAWAL_NOT_FOUND'));
        const state = dto.decision === 'approve' ? 'approved' : 'rejected';
        if (request.state === state) return;
        if (request.state !== 'pending')
          throw new ConflictException(fault('CONTROL_WITHDRAWAL_DECIDED'));
        if (state === 'approved')
          this.checkVersion(registration, dto.expectedVersion);
        else if (version(registration) !== dto.expectedVersion)
          throw new ConflictException(fault('ADMIN_ENROLLMENT_STALE'));
        const courses = registration.courses.filter(
          (code) => code.toUpperCase() !== request.courseCode.toUpperCase(),
        );
        if (
          state === 'approved' &&
          courses.length === registration.courses.length
        )
          throw new ConflictException(fault('ADMIN_ENROLLMENT_STALE'));
        const actorId = new Types.ObjectId(actor._id);
        const at = new Date();
        const gradeFilter = {
          studentId: id,
          courseId: request.courseId,
          ...term,
          cleared: { $ne: true },
        };
        const grades = db.collection<Grade>(
          connection.models.Grade?.collection.name ?? 'grades',
        );
        const componentFilter = {
          ...gradeFilter,
          examType: {
            $in: ['coursework', 'midterm', 'final'] as Grade['examType'][],
          },
        };
        const marks = await grades.find(componentFilter, { session }).toArray();
        if (
          state === 'approved' &&
          withdrawalMarkVersion(marks) !== dto.markVersion
        )
          throw new ConflictException(
            fault('CONTROL_WITHDRAWAL_MARKS_CHANGED'),
          );
        const decision = {
          ...request,
          state,
          decidedBy: actorId,
          decidedAt: at,
          ...(state === 'approved'
            ? {
                removedMarks: marks.map((mark) => ({
                  component: mark.examType,
                  score: mark.grade,
                  status: mark.status,
                  revision: mark.rev ?? 0,
                })),
              }
            : {}),
        };
        const saved = await registrations.updateOne(
          {
            _id: registration._id,
            controlWithdrawals: {
              $elemMatch: { operationId: requestId, state: 'pending' },
            },
          },
          {
            $set: {
              'controlWithdrawals.$[request]': decision,
              lastEditedBy: actorId,
              lastEditedAt: at,
              ...(state === 'approved'
                ? {
                    courses,
                    totalCreditHours: Math.max(
                      0,
                      registration.totalCreditHours - request.creditHours,
                    ),
                  }
                : {}),
            },
            $inc: { editCount: 1 },
            ...(state === 'approved'
              ? {
                  $push: {
                    administrativeChanges: {
                      action: 'withdraw' as const,
                      courseCode: request.courseCode,
                      actorId,
                      at,
                    },
                  },
                }
              : {}),
          },
          {
            session,
            arrayFilters: [
              { 'request.operationId': requestId, 'request.state': 'pending' },
            ],
          },
        );
        if (!saved.matchedCount)
          throw new ConflictException(fault('CONTROL_WITHDRAWAL_DECIDED'));
        if (state === 'approved') {
          await grades.updateMany(
            componentFilter,
            {
              $set: { cleared: true, isPublished: false, updatedBy: actorId },
              $unset: { controlApprovedRev: '' },
              $inc: { rev: 1 },
            },
            { session },
          );
        }
        await db
          .collection(
            connection.models.ControlSheet?.collection.name ?? 'control_sheets',
          )
          .updateMany(
            { courseId: request.courseId, ...term },
            { $inc: { revision: 1 } },
            { session },
          );
      });
    } finally {
      await session.endSession();
    }
    await this.invalidate(true);
    return { success: true };
  }
}

function withdrawalMarkVersion(
  marks: Array<Pick<Grade, 'examType' | 'rev' | 'grade' | 'status'>>,
) {
  return createHash('sha256')
    .update(
      JSON.stringify(
        marks
          .map((mark) => [
            mark.examType,
            mark.rev ?? 0,
            mark.grade,
            mark.status,
          ])
          .sort(),
      ),
    )
    .digest('hex');
}
