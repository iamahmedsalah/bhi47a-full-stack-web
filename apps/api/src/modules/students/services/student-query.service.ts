import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, QueryFilter } from 'mongoose';
import {
  StudentProfile,
  StudentProfileDocument,
} from '../schemas/student-profile.schema';
import {
  CourseRegistration,
  CourseRegistrationDocument,
} from '../../registrations/schemas/course-registration.schema';
import {
  RegistrationTerm,
  RegistrationTermDocument,
} from '../../registrations/schemas/registration-term.schema';
import {
  AdvisingCase,
  AdvisingCaseDocument,
} from '../../academic-advising/schemas/advising-case.schema';
import {
  StudentAcademicProfile,
  StudentAcademicProfileDocument,
} from '../../registrations/schemas/student-academic-profile.schema';
import { isRegistrationTermCurrentlyOpen } from '../../registrations/utils/registration-term.util';
import { SearchStudentQuery } from '../dto/student.dto';
import {
  buildPaginationOptions,
  createPaginatedResult,
} from '../../../common/utils/pagination.util';
import { normalizeSearchTerm } from '../../../common/utils/search.util';

import { isControlStaff, PERMISSIONS } from '@student-portal/shared';
import type { AuthenticatedUser } from '../../auth/types/authenticated-request';
import { User, type UserDocument } from '../../users/schemas/user.schema';
import {
  Course,
  type CourseDocument,
} from '../../courses/schemas/course.schema';
import { courseStaffFilter } from '../../courses/utils/course-staff.util';
import {
  CourseStaffAssignment,
  type CourseStaffAssignmentDocument,
} from '../../attendance/schemas/course-staff-assignment.schema';

function courseReferences(course: Pick<CourseDocument, '_id' | 'code'>) {
  return [
    String(course._id),
    ...new Set([
      course.code,
      course.code.toUpperCase(),
      course.code.toLowerCase(),
    ]),
  ];
}

@Injectable()
export class StudentQueryService {
  constructor(
    @InjectModel(StudentProfile.name)
    private readonly studentProfileModel: Model<StudentProfileDocument>,
    @InjectModel(CourseRegistration.name)
    private readonly registrationModel: Model<CourseRegistrationDocument>,
    @InjectModel(RegistrationTerm.name)
    private readonly registrationTermModel: Model<RegistrationTermDocument>,
    @InjectModel(AdvisingCase.name)
    private readonly advisingCaseModel: Model<AdvisingCaseDocument>,
    @InjectModel(StudentAcademicProfile.name)
    private readonly academicProfileModel: Model<StudentAcademicProfileDocument>,
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    @InjectModel(CourseStaffAssignment.name)
    private readonly assignmentModel: Model<CourseStaffAssignmentDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
  ) {}

  private async getScopedStudentUserIds(caller?: AuthenticatedUser) {
    if (
      caller?.role !== 'staff' ||
      caller.permissions.includes(PERMISSIONS.STUDENTS_READ_ALL)
    ) {
      return undefined;
    }
    if (!Types.ObjectId.isValid(caller._id)) return [];

    const [courses, assignments, controlAccount] = await Promise.all([
      this.courseModel
        .find({ ...courseStaffFilter(caller._id), isActive: true })
        .select('_id code')
        .lean(),
      this.assignmentModel
        .find({ staffId: caller._id, isActive: true })
        .select('courseCode academicYear semester')
        .lean(),
      isControlStaff(caller.staffType)
        ? this.userModel
            .findById(caller._id)
            .select('controlCourseScopes')
            .lean()
        : null,
    ]);
    const controlScopes = controlAccount?.controlCourseScopes ?? [];
    const scopedCourses =
      assignments.length || controlScopes.length
        ? await this.courseModel
            .find({
              $or: [
                { _id: { $in: controlScopes.map(({ courseId }) => courseId) } },
                {
                  code: {
                    $in: assignments.map(({ courseCode }) => courseCode),
                  },
                },
              ],
            })
            .select('_id code')
            .lean()
        : [];
    const coursesById = new Map(
      scopedCourses.map((course) => [String(course._id), course]),
    );
    const coursesByCode = new Map(
      scopedCourses.map((course) => [course.code, course]),
    );
    const registrationScopes: QueryFilter<CourseRegistrationDocument>[] = [];
    if (courses.length) {
      registrationScopes.push({
        courses: { $in: courses.flatMap(courseReferences) },
      });
    }
    for (const { courseCode, academicYear, semester } of assignments) {
      const course = coursesByCode.get(courseCode);
      registrationScopes.push({
        academicYear,
        semester: semester as CourseRegistrationDocument['semester'],
        courses: {
          $in: course
            ? courseReferences(course)
            : [courseCode, courseCode.toLowerCase()],
        },
      });
    }
    for (const { courseId, academicYear, semester } of controlScopes) {
      const course = coursesById.get(courseId);
      if (course) {
        registrationScopes.push({
          academicYear,
          semester,
          courses: { $in: courseReferences(course) },
        });
      }
    }
    if (!registrationScopes.length) return [];

    return this.registrationModel.distinct('studentId', {
      status: { $in: ['approved', 'pending'] },
      $or: registrationScopes,
    });
  }

  async buildVisibilityFilter(
    caller?: AuthenticatedUser,
  ): Promise<QueryFilter<StudentProfileDocument>> {
    const filter: QueryFilter<StudentProfileDocument> = {};
    const studentIds = await this.getScopedStudentUserIds(caller);
    if (studentIds) filter.userId = { $in: studentIds };
    this.restrictArchived(filter, caller);
    return filter;
  }

  buildFilter(query: SearchStudentQuery): QueryFilter<StudentProfileDocument> {
    const filter: QueryFilter<StudentProfileDocument> = {};

    if (query.search) {
      const search = normalizeSearchTerm(query.search);
      const numericDigits = search.replace(/\D/g, '');
      const isPureNumeric = /^\d+$/.test(search);

      // Generate Arabic-variant tolerant regex:
      // Unify alef forms (ا, أ, إ, آ), taa marbuta/haa (ة, ه), and yaa/alef maksura (ي, ى)
      const arabicTolerant = search
        .replace(/[اأإآ]/g, '[اأإآ]')
        .replace(/[ةه]/g, '[ةه]')
        .replace(/[يى]/g, '[يى]');

      // Egyptian national ID is always 14 digits.
      // Searching a 4-8 digit academic code (like 271702) must NEVER perform an arbitrary
      // substring search across 14-digit national IDs, which causes unrelated students to match.
      const nationalIdClause =
        numericDigits.length >= 10
          ? [{ nationalId: { $regex: search, $options: 'i' } }]
          : numericDigits.length >= 8
            ? [{ nationalId: { $regex: `^${search}`, $options: 'i' } }]
            : [];

      filter.$or = [
        {
          studentCode: {
            $regex: isPureNumeric ? `^${search}` : search,
            $options: 'i',
          },
        },
        { fullName: { $regex: arabicTolerant, $options: 'i' } },
        { fullNameAr: { $regex: arabicTolerant, $options: 'i' } },
        { fullNameEn: { $regex: search, $options: 'i' } },
        { seatNumber: { $regex: search, $options: 'i' } },
        { academicEmail: { $regex: search, $options: 'i' } },
        ...nationalIdClause,
      ];
    }

    if (query.level && query.level !== 'all') {
      filter.level = query.level;
    }

    if (query.department && query.department !== 'all') {
      const dept = query.department.trim();
      if (dept === 'GENERAL' || dept === 'عام' || dept === 'الشعبة العامة') {
        filter.department = {
          $in: ['GENERAL', 'عام', 'الشعبة العامة', '', null],
        };
      } else if (
        dept === 'BIS' ||
        dept.includes('BIS') ||
        dept.includes('نظم')
      ) {
        filter.department = { $regex: /BIS|نظم معلومات/i } as any;
      } else if (
        dept === 'ACCOUNTING' ||
        dept.includes('ACCOUNTING') ||
        dept.includes('محاسب')
      ) {
        filter.department = { $regex: /ACCOUNTING|محاسب/i } as any;
      } else {
        filter.department = dept;
      }
    }

    const effectiveStatus =
      query.enrollmentStatus && query.enrollmentStatus !== 'all'
        ? query.enrollmentStatus
        : query.status && query.status !== 'all'
          ? query.status
          : undefined;

    if (effectiveStatus === 'official')
      filter.officialEnrollmentStatus = 'ENROLLED';
    else if (effectiveStatus === 'provisional')
      filter.officialEnrollmentStatus = 'PROVISIONAL';
    else if (effectiveStatus === 'ministry-archived') {
      filter.officialEnrollmentStatus = 'CANCELLED';
      filter.ministryStatus = 'REJECTED';
    } else if (effectiveStatus === 'unverified') {
      filter.officialEnrollmentStatus = { $exists: false };
      filter.enrollmentStatus = 'active';
    } else if (effectiveStatus) {
      filter.enrollmentStatus =
        effectiveStatus as StudentProfile['enrollmentStatus'];
    }

    if (
      query.isBlocked !== undefined &&
      query.isBlocked !== 'all' &&
      query.isBlocked !== ''
    ) {
      filter.isBlocked = query.isBlocked === true || query.isBlocked === 'true';
    }

    if (
      query.tuitionFeesStatus &&
      query.tuitionFeesStatus !== 'all' &&
      query.tuitionFeesStatus !== ''
    ) {
      filter.tuitionFeesStatus =
        query.tuitionFeesStatus as StudentProfile['tuitionFeesStatus'];
    }

    if (query.group && query.group !== 'all' && query.group.trim()) {
      const g = query.group.trim();
      const escaped = g.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.group = { $regex: new RegExp(`^${escaped}$`, 'i') };
    }

    return filter;
  }

  async getExportCursor(query: SearchStudentQuery, caller?: AuthenticatedUser) {
    const filter = {
      ...this.buildFilter(query),
      ...(await this.buildVisibilityFilter(caller)),
    };
    let sortField = 'studentCode';
    if (query.sortBy === 'createdAt') sortField = 'createdAt';
    else if (query.sortBy === 'fullName' || query.sortBy === 'name')
      sortField = 'fullName';
    else if (query.sortBy === 'level') sortField = 'level';
    else if (query.sortBy === 'department') sortField = 'department';
    const sortDir: 1 | -1 = query.sortOrder === 'desc' ? -1 : 1;

    return this.studentProfileModel
      .find(filter)
      .read('secondaryPreferred')
      .select(
        'studentCode fullName fullNameAr fullNameEn level department academicEmail enrollmentStatus officialEnrollmentStatus ministryStatus group section seatNumber examRoom',
      )
      .sort({ [sortField]: sortDir })
      .lean()
      .cursor({ batchSize: 1000 });
  }

  async findAll(query: SearchStudentQuery, caller?: AuthenticatedUser) {
    const { page, limit, skip } = buildPaginationOptions(query);

    const canViewNationalId = Boolean(
      caller?.role === 'admin' ||
      caller?.permissions?.includes(PERMISSIONS.STUDENTS_VIEW_NATIONAL_ID),
    );

    const filter = {
      ...this.buildFilter(query),
      ...(await this.buildVisibilityFilter(caller)),
    };

    let sortField = 'createdAt';
    if (query.sortBy === 'studentCode') sortField = 'studentCode';
    else if (query.sortBy === 'fullName' || query.sortBy === 'name')
      sortField = 'fullName';
    else if (query.sortBy === 'level') sortField = 'level';
    else if (query.sortBy === 'department') sortField = 'department';
    else if (query.sortBy === 'createdAt') sortField = 'createdAt';

    const sortDir: 1 | -1 =
      query.sortOrder === 'asc'
        ? 1
        : query.sortOrder === 'desc'
          ? -1
          : sortField === 'studentCode' || sortField === 'fullName'
            ? 1
            : -1;

    // Strict projection: Only include nationalId if caller is authorized.
    // If unauthorized, nationalId is completely excluded from database projection.
    const canViewPhone = this.canViewPhone(caller);
    const projection = [
      canViewNationalId ? '+nationalId' : '-nationalId',
      ...(canViewPhone ? [] : ['-phone']),
    ].join(' ');
    const userPopulateSelect = [
      'isActive lastLoginAt mustChangePassword',
      ...(canViewNationalId ? ['+nationalId'] : []),
      ...(canViewPhone ? ['phone'] : []),
    ].join(' ');

    const [items, total] = await Promise.all([
      this.studentProfileModel
        .find(filter)
        .read('secondaryPreferred')
        .select(projection)
        .populate('userId', userPopulateSelect)
        .sort({ [sortField]: sortDir })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.studentProfileModel.countDocuments(filter),
    ]);

    if (query.search) {
      const cleanSearch = normalizeSearchTerm(query.search).trim();
      const exactIndex = items.findIndex(
        (it) => it.studentCode?.trim() === cleanSearch,
      );
      if (exactIndex > 0) {
        const [exactMatch] = items.splice(exactIndex, 1);
        items.unshift(exactMatch);
      }
    }

    const enrichedItems = await this.attachRegistrationSummaries(
      items,
      canViewNationalId,
    );
    return createPaginatedResult(enrichedItems, total, page, limit);
  }

  async findById(id: string, caller?: AuthenticatedUser) {
    const filter = await this.buildVisibilityFilter(caller);
    const canViewNationalId = Boolean(
      caller?.role === 'admin' ||
      caller?.permissions?.includes(PERMISSIONS.STUDENTS_VIEW_NATIONAL_ID),
    );

    const canViewPhone = this.canViewPhone(caller);
    const projection = [
      canViewNationalId ? '+nationalId' : '-nationalId',
      ...(canViewPhone ? [] : ['-phone']),
    ].join(' ');
    const userPopulateSelect = [
      'isActive lastLoginAt mustChangePassword',
      ...(canViewNationalId ? ['+nationalId'] : []),
      ...(canViewPhone ? ['phone'] : []),
    ].join(' ');

    let profile = Types.ObjectId.isValid(id)
      ? await this.studentProfileModel
          .findOne({ ...filter, _id: id })
          .select(projection)
          .populate('userId', userPopulateSelect)
          .lean()
      : null;

    if (!profile) {
      const orConditions: Record<string, any>[] = [{ studentCode: id }];
      if (Types.ObjectId.isValid(id)) {
        orConditions.push({ userId: new Types.ObjectId(id) }, { userId: id });
      }
      profile = await this.studentProfileModel
        .findOne({ ...filter, $or: orConditions })
        .select(projection)
        .populate('userId', userPopulateSelect)
        .lean();
    }

    if (!profile) {
      throw new NotFoundException('الطالب غير موجود');
    }

    if (
      (!profile.address ||
        !profile.guardians ||
        profile.guardians.length === 0) &&
      profile.studentCode
    ) {
      try {
        const admissionRequest = await this.studentProfileModel.db
          .collection('admission_requests')
          .findOne({ studentCode: profile.studentCode, status: 'APPROVED' });
        if (admissionRequest) {
          if (!profile.address && admissionRequest.address) {
            (profile as any).address = admissionRequest.address;
          }
          if (
            (!profile.guardians || profile.guardians.length === 0) &&
            Array.isArray(admissionRequest.guardians)
          ) {
            (profile as any).guardians = admissionRequest.guardians;
          }
          if (canViewPhone && !profile.phone && admissionRequest.phone) {
            (profile as any).phone = admissionRequest.phone;
          }
        }
      } catch {
        // ignore admission lookup errors
      }
    }
    const userPhone = (profile as any)?.userId?.phone;
    if (canViewPhone && !(profile as any).phone && userPhone) {
      (profile as any).phone = userPhone;
    }

    const [enriched] = await this.attachRegistrationSummaries(
      [profile],
      canViewNationalId,
    );
    return enriched;
  }

  private canViewPhone(caller?: AuthenticatedUser) {
    return (
      caller?.role === 'admin' ||
      caller?.permissions?.some(
        (permission) =>
          permission === PERMISSIONS.STUDENTS_VIEW_PHONE ||
          permission === PERMISSIONS.STUDENTS_WRITE,
      ) === true
    );
  }

  private canViewArchived(caller?: AuthenticatedUser) {
    return (
      !caller ||
      caller.role === 'admin' ||
      caller.permissions.includes(PERMISSIONS.ADMISSIONS_ARCHIVE_READ)
    );
  }

  private restrictArchived(
    filter: QueryFilter<StudentProfileDocument>,
    caller?: AuthenticatedUser,
  ) {
    if (!this.canViewArchived(caller))
      filter.$and = [
        ...(filter.$and ?? []),
        { ministryStatus: { $ne: 'REJECTED' } },
      ];
  }

  private getProfileUserId(
    profile: Record<string, any>,
  ): Types.ObjectId | null {
    const rawUserId = profile?.userId?._id ?? profile?.userId;
    if (!rawUserId) return null;
    if (rawUserId instanceof Types.ObjectId) return rawUserId;
    if (typeof rawUserId === 'string' && Types.ObjectId.isValid(rawUserId)) {
      return new Types.ObjectId(rawUserId);
    }
    return null;
  }

  private async attachRegistrationSummaries<T extends Record<string, any>>(
    profiles: T[],
    canViewNationalId: boolean = false,
  ): Promise<Array<T & { registrationSummary: Record<string, unknown> }>> {
    if (profiles.length === 0) return [];

    const userIds = profiles
      .map((profile) => this.getProfileUserId(profile))
      .filter((id): id is Types.ObjectId => Boolean(id));

    if (userIds.length === 0) {
      return profiles.map((p) => {
        const rest = { ...(p as any) };
        delete rest.nationalIdMasked;
        if (rest.userId && typeof rest.userId === 'object') {
          delete rest.userId.nationalIdMasked;
        }

        let nationalIdValue: string | undefined = undefined;
        if (canViewNationalId) {
          nationalIdValue = p.nationalId || p.userId?.nationalId;
        } else {
          delete rest.nationalId;
          if (rest.userId && typeof rest.userId === 'object') {
            delete rest.userId.nationalId;
          }
        }

        return {
          ...rest,
          ...(canViewNationalId && nationalIdValue
            ? { nationalId: nationalIdValue }
            : {}),
          registrationSummary: {
            isTermOpen: false,
            status: 'none',
            courseCount: 0,
            totalCreditHours: 0,
            advisingStatus: 'none',
          },
        };
      });
    }

    const currentTerms = await this.registrationTermModel
      .find({ isCurrent: true })
      .sort({ updatedAt: -1, academicYear: -1 })
      .limit(3)
      .lean();

    const activeTerm =
      currentTerms.find((term) => isRegistrationTermCurrentlyOpen(term)) ??
      currentTerms[0];

    const termFilter = activeTerm
      ? {
          academicYear: activeTerm.academicYear,
          semester: activeTerm.semester,
        }
      : null;

    const [registrations, advisingCases, academicProfiles] = await Promise.all([
      termFilter
        ? this.registrationModel
            .find({ studentId: { $in: userIds }, ...termFilter })
            .select(
              'studentId academicYear semester status courses totalCreditHours',
            )
            .lean()
        : Promise.resolve([]),
      termFilter
        ? this.advisingCaseModel
            .find({ studentId: { $in: userIds }, ...termFilter })
            .select('studentId status')
            .lean()
        : Promise.resolve([]),
      this.academicProfileModel
        .find({ studentId: { $in: userIds } })
        .select(
          'studentId gpa academicWarnings completedCourses failedCourses completedCreditHours',
        )
        .lean(),
    ]);

    const registrationByStudent = new Map(
      registrations.map((registration) => [
        registration.studentId.toString(),
        registration,
      ]),
    );
    const advisingByStudent = new Map(
      advisingCases.map((advisingCase) => [
        advisingCase.studentId.toString(),
        advisingCase,
      ]),
    );
    const academicByStudent = new Map(
      academicProfiles.map((ap) => [ap.studentId.toString(), ap]),
    );

    return profiles.map((profile) => {
      const key = this.getProfileUserId(profile)?.toHexString() ?? '';
      const registration = registrationByStudent.get(key);
      const advisingCase = advisingByStudent.get(key);
      const academicProfile = academicByStudent.get(key);

      const registrationSummary = {
        academicYear: registration?.academicYear ?? activeTerm?.academicYear,
        semester: registration?.semester ?? activeTerm?.semester,
        isTermOpen: activeTerm
          ? isRegistrationTermCurrentlyOpen(activeTerm)
          : false,
        status: registration?.status ?? 'none',
        registrationId: registration?._id?.toString(),
        courseCount: registration?.courses?.length ?? 0,
        totalCreditHours: registration?.totalCreditHours ?? 0,
        advisingCaseId: advisingCase?._id?.toString(),
        advisingStatus: advisingCase?.status ?? 'none',
      };

      const restProfile = { ...(profile as any) };
      delete restProfile.nationalIdMasked;
      if (restProfile.userId && typeof restProfile.userId === 'object') {
        delete restProfile.userId.nationalIdMasked;
      }

      let nationalIdValue: string | undefined = undefined;
      if (canViewNationalId) {
        nationalIdValue = profile.nationalId || profile.userId?.nationalId;
      } else {
        delete restProfile.nationalId;
        if (restProfile.userId && typeof restProfile.userId === 'object') {
          delete restProfile.userId.nationalId;
        }
      }

      const completedCreditHours =
        academicProfile?.completedCreditHours ??
        (academicProfile?.completedCourses?.length
          ? academicProfile.completedCourses.length * 3
          : 0);

      return {
        ...restProfile,
        ...(canViewNationalId && nationalIdValue
          ? { nationalId: nationalIdValue }
          : {}),
        registrationSummary,
        academicProfile: academicProfile
          ? {
              gpa: academicProfile.gpa,
              academicWarnings: academicProfile.academicWarnings,
              completedCourses: academicProfile.completedCourses,
              failedCourses: academicProfile.failedCourses,
              completedCreditHours,
            }
          : undefined,
        completedCreditHours,
        gpa: academicProfile?.gpa ?? profile.gpa,
        academicWarnings:
          academicProfile?.academicWarnings ?? profile.academicWarnings,
      };
    });
  }
}
