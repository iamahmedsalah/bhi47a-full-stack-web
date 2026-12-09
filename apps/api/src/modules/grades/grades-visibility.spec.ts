import {
  ForbiddenException,
  BadRequestException,
  ConflictException,
  NotFoundException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Types } from 'mongoose';
import {
  isReleasedGradeVisible,
  type GradeVisibilitySettings,
  PERMISSIONS,
} from '@student-portal/shared';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import type { AuthenticatedUser } from '../auth/types/authenticated-request';
import { PERMISSIONS_KEY } from '../auth/decorators/permissions.decorator';
import { GradesController } from './grades.controller';
import { GradesService } from './grades.service';
import { PublishGradesDto, UpdateGradesSettingsDto } from './dto/grade.dto';
import { ControlAccessService } from '../control/services/control-access.service';

const student = { level: '1', studentCode: '260001' };
const midterm = { courseCode: 'CS101', examType: 'midterm' };

const revisionReader = GradesService.prototype as unknown as {
  publicationRevision: () => Promise<number>;
};
beforeEach(() => {
  jest.spyOn(revisionReader, 'publicationRevision').mockResolvedValue(0);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('Staff grade permissions and course scope', () => {
  const courseId = new Types.ObjectId();
  const academicYear = '2026-2027';
  const staff: AuthenticatedUser = {
    _id: String(new Types.ObjectId()),
    role: 'staff',
    staffType: 'control',
    name: 'Scoped staff',
    permissions: [PERMISSIONS.GRADES_READ, PERMISSIONS.GRADES_EXPORT],
    mustChangePassword: false,
    tokenVersion: 1,
  };
  const courseScopes = [
    { courseId: String(courseId), academicYear, semester: 'first' },
  ];

  function fixture(scopes = courseScopes) {
    const course = { _id: courseId, code: 'CS101' };
    const target = {
      ...courseScopes[0],
      courseId,
      examType: 'midterm',
      courseCode: course.code,
    };
    const query = (value: unknown) => {
      const result = {
        select: () => result,
        sort: () => result,
        skip: () => result,
        limit: () => result,
        populate: () => result,
        lean: () => Promise.resolve(value),
      };
      return result;
    };
    const gradeModel = {
      find: jest.fn(() => query([])),
      countDocuments: jest.fn().mockResolvedValue(0),
      findById: jest.fn(() =>
        Object.assign(Promise.resolve(target), query(target)),
      ),
      findOneAndUpdate: jest.fn(),
      findOneAndDelete: jest.fn(),
    };
    const controlAccess = new ControlAccessService(
      { findById: () => query(course) } as never,
      {} as never,
      { findById: () => query({ controlCourseScopes: scopes }) } as never,
    );
    const service = Object.assign(
      Object.create(GradesService.prototype) as GradesService,
      {
        gradeModel,
        controlAccess,
        courseModel: { findOne: () => Promise.resolve(course) },
        userModel: {
          findOne: () => Promise.resolve({ _id: new Types.ObjectId() }),
        },
        bumpPublicationRevision: jest.fn().mockResolvedValue(undefined),
        assertSheetEditable: jest.fn().mockResolvedValue(undefined),
      },
    );
    return { service, gradeModel, controller: new GradesController(service) };
  }

  it('uses the same course, year and term filter for the list, count and export', async () => {
    const { controller, gradeModel } = fixture();
    const filter = {
      $or: [{ courseId, academicYear, semester: 'first' }],
      courseCode: 'CS102',
    };
    await controller.findAll({ courseCode: 'cs102' }, staff);
    await controller.exportRows({ courseCode: 'cs102' }, staff);
    expect(gradeModel.find).toHaveBeenCalledTimes(2);
    expect(gradeModel.find).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining(filter),
    );
    expect(gradeModel.find).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining(filter),
    );
    expect(gradeModel.countDocuments).toHaveBeenCalledWith(
      expect.objectContaining(filter),
    );
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        Reflect.get(GradesController.prototype, 'exportRows'),
      ),
    ).toEqual([PERMISSIONS.GRADES_READ, PERMISSIONS.GRADES_EXPORT]);
  });

  it('rejects moves to an unassigned term and deletion when no course is assigned', async () => {
    const { service, gradeModel } = fixture();
    await expect(
      service.update('synthetic', { semester: 'second' }, staff),
    ).rejects.toThrow(ForbiddenException);
    expect(gradeModel.findOneAndUpdate).not.toHaveBeenCalled();

    const unassigned = fixture([]);
    await expect(unassigned.service.remove('synthetic', staff)).rejects.toThrow(
      ForbiddenException,
    );
    expect(unassigned.gradeModel.findOneAndDelete).not.toHaveBeenCalled();
    await unassigned.controller.findAll({}, staff);
    expect(unassigned.gradeModel.find).toHaveBeenCalledWith(
      expect.objectContaining({ courseId: { $in: [] } }),
    );
  });

  it('preserves publication when a scoped grade writer saves without a publication choice', async () => {
    const { service, gradeModel } = fixture();
    gradeModel.findOneAndUpdate.mockResolvedValue({
      isPublished: true,
      examType: 'midterm',
    });
    await service.saveGrade(
      {
        studentCode: '260001',
        courseCode: 'CS101',
        academicYear,
        semester: 'first',
        examType: 'midterm',
        grade: 15,
        maxGrade: 20,
      },
      staff,
    );
    expect(gradeModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ courseId }),
      expect.objectContaining({ $setOnInsert: { isPublished: false } }),
      { new: true, upsert: true },
    );
  });
});

describe('Selected Control releases', () => {
  const fixture = () => {
    const courses = Array.from({ length: 5 }, (_, index) => ({
      _id: new Types.ObjectId(),
      code: `CS10${index + 1}`,
    }));
    const sheets = courses.map((course) => ({
      _id: new Types.ObjectId(),
      courseId: course._id,
      courseCode: course.code,
      component: 'final',
    }));
    const actor = {
      _id: String(new Types.ObjectId()),
      role: 'staff',
      name: 'Test publisher',
    } as AuthenticatedUser;
    const dto = {
      academicYear: '2026-2027',
      semester: 'first' as const,
      examType: 'final' as const,
      isPublished: true,
      courseIds: courses.map(({ _id }) => String(_id)),
    };
    const releases = {
      preview: jest.fn((sheet: (typeof sheets)[number]) => {
        if (sheet === sheets[4])
          return Promise.reject(new ConflictException('Unapproved release'));
        return Promise.resolve({
          digest: 'a'.repeat(64),
          count: 2,
          activeReleaseId: null,
        });
      }),
      describePublication: jest.fn().mockResolvedValue({
        state: 'first',
        baseline: 'none',
        previous: null,
        changes: { added: 2, changed: 0, removed: 0 },
      }),
      prepare: jest.fn().mockResolvedValue(undefined),
      activate: jest.fn().mockResolvedValue({
        _id: new Types.ObjectId(),
        digest: 'a'.repeat(64),
      }),
    };
    const session = {
      withTransaction: jest.fn(async (work: () => Promise<void>) => work()),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const select = (filter: { courseId: { $in: Types.ObjectId[] } }) => {
      const matches = sheets.filter((sheet) =>
        filter.courseId.$in.some((id) => id.equals(sheet.courseId)),
      );
      return {
        lean: () => Promise.resolve(matches),
        session: () => ({ lean: () => Promise.resolve(matches) }),
      };
    };
    const controlAccess = {
      assertPermission: jest.fn(),
      listScopedCourseIds: jest
        .fn()
        .mockResolvedValue(courses.map(({ _id }) => _id)),
    };
    const updateMany = jest.fn().mockResolvedValue({ modifiedCount: 4 });
    const schedule = jest.fn();
    const service = Object.assign(
      Object.create(GradesService.prototype) as GradesService,
      {
        controlAccess,
        controlSheetModel: { find: jest.fn(select), updateOne: jest.fn() },
        courseModel: {
          find: jest.fn(() => ({
            select: () => ({ lean: () => Promise.resolve(courses) }),
          })),
          countDocuments: jest.fn((filter: { _id: { $in: string[] } }) => ({
            session: () => Promise.resolve(filter._id.$in.length),
          })),
        },
        gradeModel: {
          db: {
            startSession: () => Promise.resolve(session),
            collection: () => ({ updateOne: jest.fn().mockResolvedValue({}) }),
          },
          updateMany,
        },
        controlAudit: { create: jest.fn() },
        scheduleControlReleases: schedule,
      },
    );
    Object.defineProperty(service, 'controlReleases', { value: releases });
    return {
      courses,
      sheets,
      actor,
      dto,
      service,
      session,
      releases,
      controlAccess,
      updateMany,
      schedule,
    };
  };

  it('reports readiness per course and publishes only the confirmed digest set', async () => {
    const { dto, service, actor, sheets, session, releases, updateMany } =
      fixture();
    const checked = await service.previewControlRelease(dto, actor);
    expect(checked.sheets).toHaveLength(4);
    expect(checked).toHaveProperty('blocked', [
      expect.objectContaining({ courseCode: 'CS105', reason: 'unapproved' }),
    ]);
    const readyIds = dto.courseIds.slice(0, 4);
    await service.publishSelectedControlReleases(
      { ...dto, courseIds: readyIds, releaseDigests: checked.releaseDigests },
      actor,
    );
    expect(session.withTransaction).toHaveBeenCalledTimes(1);
    expect(releases.activate).toHaveBeenCalledTimes(4);
    expect(
      releases.activate.mock.calls.some(([sheet]) => sheet === sheets[4]),
    ).toBe(false);
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        courseId: { $in: readyIds.map((id) => new Types.ObjectId(id)) },
      }),
      { $set: { isPublished: true } },
      { session },
    );
  });

  it('rejects out-of-scope courses and missing or unrelated preview digests', async () => {
    const { dto, service, actor, courses, sheets, controlAccess, releases } =
      fixture();
    controlAccess.listScopedCourseIds.mockResolvedValueOnce([courses[0]._id]);
    await expect(
      service.previewControlRelease(dto, actor),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.publishSelectedControlReleases(
        {
          ...dto,
          courseIds: dto.courseIds.slice(0, 1),
          releaseDigests: { [String(sheets[4]._id)]: 'a'.repeat(64) },
        },
        actor,
      ),
    ).rejects.toThrow('Release preview changed');
    expect(releases.activate).not.toHaveBeenCalled();
  });

  it('propagates a stale preview conflict without updating grade visibility or scheduling jobs', async () => {
    const { dto, service, actor, sheets, releases, updateMany, schedule } =
      fixture();
    releases.activate.mockRejectedValueOnce(
      new ConflictException('Release preview changed; preview again'),
    );
    await expect(
      service.publishSelectedControlReleases(
        {
          ...dto,
          courseIds: dto.courseIds.slice(0, 1),
          releaseDigests: { [String(sheets[0]._id)]: 'a'.repeat(64) },
        },
        actor,
      ),
    ).rejects.toThrow('Release preview changed');
    expect(updateMany).not.toHaveBeenCalled();
    expect(schedule).not.toHaveBeenCalled();
  });
});

describe('Released grade visibility', () => {
  it('hides previously loaded results if tuition eligibility changes during the read', async () => {
    const studentId = new Types.ObjectId();
    const closed = {
      isOpen: false,
      reason: 'tuition_blocked',
      visibilityVersion: '2',
    };
    const service = Object.assign(
      Object.create(GradesService.prototype) as GradesService,
      {
        loadStudentResultsContext: jest.fn().mockResolvedValue([{}, null, 1]),
        evaluateStudentResultsStatus: jest.fn().mockResolvedValue({
          isOpen: true,
          visibilityVersion: '1',
        }),
        getStudentResultsStatus: jest.fn().mockResolvedValue(closed),
        loadStudentResultRows: jest.fn().mockResolvedValue([{ grade: 20 }]),
        studentAcademicProfileModel: {
          findOne: () => ({
            select: () => ({ lean: () => Promise.resolve(null) }),
          }),
        },
        studentProfileModel: {
          findOne: () => ({
            select: () => ({ lean: () => Promise.resolve(null) }),
          }),
        },
      },
    );
    await expect(
      service.getStudentResultsPage(String(studentId)),
    ).resolves.toEqual({
      status: closed,
      results: [],
      academic: null,
    });
  });

  it('processes notifications for midterm releases without recalculating academic records', async () => {
    const midtermStudent = new Types.ObjectId();
    const finalStudent = new Types.ObjectId();
    const jobs = [
      { _id: new Types.ObjectId(), studentId: midtermStudent, academic: false },
      { _id: new Types.ObjectId(), studentId: finalStudent, academic: true },
    ];
    const academicLookup = jest.fn().mockReturnValue({
      toArray: () => Promise.resolve([{ _id: finalStudent }]),
    });
    const collection = (name: string) => {
      if (name === 'control_reconciliation_leases')
        return {
          findOneAndUpdate: () => Promise.resolve({}),
          deleteOne: () => Promise.resolve({}),
        };
      if (name === 'control_release_outbox')
        return {
          find: () => ({
            sort: () => ({
              limit: () => ({ toArray: () => Promise.resolve(jobs) }),
            }),
          }),
        };
      return { find: academicLookup };
    };
    const sync = jest.fn().mockResolvedValue([]);
    const flush = jest.fn().mockResolvedValue({});
    const service = Object.assign(
      Object.create(GradesService.prototype) as GradesService,
      {
        gradeModel: { db: { collection } },
        syncPublishedAcademicProgress: sync,
      },
    );
    Object.defineProperty(service, 'controlReleases', {
      value: { flushOutbox: flush },
    });

    await service.processControlReleases();
    expect(academicLookup).toHaveBeenCalledWith({
      _id: { $in: [finalStudent] },
    });
    expect(sync).toHaveBeenCalledWith([String(finalStudent)]);
    expect(flush).toHaveBeenCalledWith(jobs.map((job) => job._id));
  });

  it('previews only students in the approved digest and calculates projected values without saving', async () => {
    const studentId = new Types.ObjectId('100000000000000000000001');
    const sheetId = '100000000000000000000002';
    const scope = {
      academicYear: '2026-2027',
      semester: 'first' as const,
      examType: 'final' as const,
    };
    const dto = {
      ...scope,
      studentCode: student.studentCode,
      releaseDigests: { [sheetId]: 'approved' },
    };
    const draft = { digest: 'approved', marks: [{ studentId }], results: [] };
    const sync = jest.fn().mockResolvedValue([
      {
        academicLevel: '1',
        officialGpa: 3.3,
        completedCredits: 3,
        academicWarnings: 0,
      },
    ]);
    const loadRows = jest.fn().mockResolvedValue([
      {
        examType: 'final',
        officialResult: { official: true, total: 80 },
      },
    ]);
    const status = jest
      .fn()
      .mockResolvedValueOnce({ isOpen: false, reason: 'system_closed' })
      .mockResolvedValue({ isOpen: true, studentLevel: '1' });
    const service = Object.create(GradesService.prototype) as GradesService;
    Object.assign(service, {
      userModel: {
        findOne: () => ({
          select: () => ({
            lean: () => Promise.resolve({ _id: studentId, name: 'Student' }),
          }),
        }),
      },
      controlReleaseSheets: () => Promise.resolve([{ _id: sheetId }]),
      getStudentResultsStatus: status,
      syncPublishedAcademicProgress: sync,
      loadStudentResultRows: loadRows,
    });
    Object.defineProperty(service, 'controlReleases', {
      value: { preview: () => Promise.resolve(draft) },
    });
    const handler: unknown = Object.getOwnPropertyDescriptor(
      GradesController.prototype,
      'previewStudentRelease',
    )?.value;
    if (typeof handler !== 'function')
      throw new Error('Missing student preview endpoint');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([
      PERMISSIONS.GRADES_PUBLISH,
    ]);
    await expect(service.previewStudentRelease(dto)).resolves.toMatchObject({
      simulatedWindow: true,
      academic: { gpa: 3.3, completedCreditHours: 3 },
    });
    expect(status).toHaveBeenLastCalledWith(String(studentId), true);
    expect(sync).toHaveBeenCalledWith([String(studentId)], {
      dryRun: true,
      previewReleases: [draft],
    });
    expect(loadRows).toHaveBeenLastCalledWith(
      String(studentId),
      [draft],
      dto,
      true,
    );
    await expect(
      service.previewStudentRelease({
        ...dto,
        releaseDigests: { [sheetId]: 'stale' },
      }),
    ).rejects.toThrow(ConflictException);
    draft.marks = [{ studentId: new Types.ObjectId() }];
    await expect(service.previewStudentRelease(dto)).rejects.toThrow(
      NotFoundException,
    );
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('previews currently published rows without simulating a closed result window', async () => {
    const studentId = new Types.ObjectId();
    const status = jest
      .fn()
      .mockResolvedValueOnce({
        isOpen: false,
        reason: 'ended',
        studentLevel: '2',
      })
      .mockResolvedValueOnce({
        isOpen: false,
        reason: 'tuition_blocked',
        studentLevel: '2',
      })
      .mockResolvedValue({ isOpen: true, studentLevel: '2' });
    const marks = [{ examType: 'midterm', grade: 13 }];
    const loadRows = jest.fn().mockResolvedValue(marks);
    const service = Object.create(GradesService.prototype) as GradesService;
    Object.assign(service, {
      controlAccess: {
        assertPermission: jest.fn(),
        listScopedCourseIds: jest.fn().mockResolvedValue(null),
      },
      userModel: {
        findOne: () => ({
          select: () => ({ lean: () => Promise.resolve({ _id: studentId }) }),
        }),
      },
      getStudentResultsStatus: status,
      loadStudentResultRows: loadRows,
    });
    const dto = {
      academicYear: '2026-2027',
      semester: 'first' as const,
      studentCode: '268006',
    };
    const admin = { role: 'admin' } as AuthenticatedUser;
    for (const reason of ['ended', 'tuition_blocked']) {
      await expect(
        service.previewPublishedStudentResults(dto, admin),
      ).resolves.toMatchObject({
        simulatedWindow: false,
        status: { reason },
        grades: [],
      });
    }
    expect(loadRows).not.toHaveBeenCalled();
    await expect(
      service.previewPublishedStudentResults(dto, admin),
    ).resolves.toMatchObject({
      grades: marks,
      scoped: false,
    });
    expect(status).toHaveBeenLastCalledWith(String(studentId));
    expect(loadRows).toHaveBeenCalledWith(String(studentId), [], undefined);
  });

  it('keeps published preview within staff course and term scope', async () => {
    const studentId = new Types.ObjectId();
    const courseId = new Types.ObjectId();
    const allowed = {
      courseId,
      examType: 'final',
      grade: 16,
      officialResult: { official: true },
    };
    const registration = jest
      .fn()
      .mockResolvedValue({ _id: new Types.ObjectId() });
    const read = jest
      .fn()
      .mockResolvedValue([
        allowed,
        { courseId: new Types.ObjectId(), grade: 21 },
      ]);
    const service = Object.create(GradesService.prototype) as GradesService;
    Object.assign(service, {
      controlAccess: {
        assertPermission: jest.fn(),
        listScopedCourseIds: jest.fn().mockResolvedValue([courseId]),
      },
      userModel: {
        findOne: () => ({
          select: () => ({ lean: () => Promise.resolve({ _id: studentId }) }),
        }),
      },
      courseModel: {
        find: () => ({
          select: () => ({ lean: () => Promise.resolve([{ code: '213' }]) }),
        }),
      },
      gradeModel: { db: { collection: () => ({ findOne: registration }) } },
      getStudentResultsStatus: jest
        .fn()
        .mockResolvedValue({ isOpen: true, studentLevel: '2' }),
      loadStudentResultRows: read,
    });
    const staff = { role: 'staff' } as AuthenticatedUser;
    const dto = {
      academicYear: '2026-2027',
      semester: 'first' as const,
      studentCode: '268006',
    };
    const preview = await service.previewPublishedStudentResults(dto, staff);
    expect(preview.grades).toEqual([allowed]);
    expect(preview.academic).toEqual({ level: '2' });
    expect(preview.scoped).toBe(true);
    expect(read).toHaveBeenCalledWith(String(studentId), [], dto);
    expect(registration).toHaveBeenCalledWith(
      {
        studentId,
        academicYear: dto.academicYear,
        semester: dto.semester,
        status: 'approved',
        courses: { $in: ['213'] },
      },
      { projection: { _id: 1 } },
    );
    registration.mockResolvedValue(null);
    await expect(
      service.previewPublishedStudentResults(dto, staff),
    ).rejects.toThrow(NotFoundException);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('rejects course reset for staff even if all permissions are granted', async () => {
    const service = Object.create(GradesService.prototype) as GradesService;
    await expect(
      service.resetControlCourse(
        {
          courseCode: '111',
          academicYear: '2026-2027',
          semester: 'first',
          confirmation: '111',
          reason: 'Test cleanup',
        },
        {
          _id: '100000000000000000000001',
          role: 'staff',
          permissions: Object.values(PERMISSIONS),
        } as Parameters<GradesService['resetControlCourse']>[1],
      ),
    ).rejects.toThrow(ForbiddenException);
  });
  it('leaves post-commit reconciliation to the worker', () => {
    const processControlReleases = jest.fn();
    const service = Object.assign(
      Object.create(GradesService.prototype) as GradesService,
      {
        processControlReleases,
      },
    );
    expect(service.scheduleControlReleases()).toEqual({ scheduled: true });
    expect(processControlReleases).not.toHaveBeenCalled();
  });
  it('reports enabled student columns even before a final release exists', async () => {
    const settings = {
      gradesSystemOpen: true,
      gradesPublishedExamTypes: ['midterm', 'final', 'coursework'],
    };
    const service = Object.assign(
      Object.create(GradesService.prototype) as GradesService,
      {
        systemSettingsModel: { findOne: () => Promise.resolve(settings) },
        studentProfileModel: {
          findOne: () => ({
            select: () => ({ lean: () => Promise.resolve({ level: '3' }) }),
          }),
        },
      },
    );
    expect(
      await service.getStudentResultsStatus('100000000000000000000001'),
    ).toMatchObject({ visibleExamTypes: ['midterm', 'final'] });
    settings.gradesPublishedExamTypes = ['midterm'];
    expect(
      await service.getStudentResultsStatus('100000000000000000000001'),
    ).toMatchObject({ visibleExamTypes: ['midterm'] });
  });
  it('keeps instructor quiz publication independent from official result settings but respects holds', async () => {
    const profile = { isBlocked: false };
    const published = [{ courseCode: '111', isPublished: true, quizzes: [] }];
    const find = jest.fn().mockReturnValue({
      sort: () => ({ lean: () => Promise.resolve(published) }),
    });
    const settingsRead = jest.fn();
    const service = Object.assign(
      Object.create(GradesService.prototype) as GradesService,
      {
        courseQuizModel: { find },
        systemSettingsModel: { findOne: settingsRead },
        studentProfileModel: {
          findOne: () => ({
            select: () => ({ lean: () => Promise.resolve(profile) }),
          }),
        },
      },
    );
    const studentId = '100000000000000000000001';
    expect(await service.findStudentQuizzes(studentId)).toEqual(published);
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({ isPublished: true }),
    );
    expect(settingsRead).not.toHaveBeenCalled();
    profile.isBlocked = true;
    expect(await service.findStudentQuizzes(studentId)).toEqual([]);
    await expect(
      service.publishGrades({ examType: 'quiz', isPublished: true }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.previewControlRelease({ examType: 'quiz', isPublished: true }),
    ).rejects.toThrow(BadRequestException);
    expect(
      await validate(
        plainToInstance(PublishGradesDto, {
          examType: 'quiz',
          isPublished: true,
        }),
      ),
    ).not.toHaveLength(0);
  });

  it('applies the provisional quiz policy to the result term and denies archived students', async () => {
    const term = { academicYear: '2026-2027', semester: 'second' };
    const quiz = { ...term, isPublished: true, courseCode: '111' };
    const profile = { officialEnrollmentStatus: 'PROVISIONAL' };
    const findPolicy = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ quiz: true });
    const service = Object.assign(
      Object.create(GradesService.prototype) as GradesService,
      {
        courseQuizModel: {
          find: () => ({
            sort: () => ({ lean: () => Promise.resolve([quiz]) }),
          }),
          db: { db: { collection: () => ({ findOne: findPolicy }) } },
        },
        studentProfileModel: {
          findOne: () => ({
            select: () => ({ lean: () => Promise.resolve(profile) }),
          }),
        },
      },
    );
    const id = '100000000000000000000001';
    expect(await service.findStudentQuizzes(id)).toEqual([]);
    expect(await service.findStudentQuizzes(id)).toEqual([quiz]);
    expect(findPolicy).toHaveBeenCalledWith({ _id: '2026-2027:second' });
    profile.officialEnrollmentStatus = 'CANCELLED';
    expect(await service.findStudentQuizzes(id)).toEqual([]);
    expect(findPolicy).toHaveBeenCalledTimes(2);
  });

  it('limits unscoped grade publication to coursework, midterm and final without touching quizzes', async () => {
    const stop = new Error('stop before writes');
    const find = jest.fn();
    find.mockReturnValue({
      select: () => ({ lean: () => Promise.reject(stop) }),
    });
    const quizWrite = jest.fn();
    const service = Object.assign(
      Object.create(GradesService.prototype) as GradesService,
      {
        gradeModel: { find },
        courseQuizModel: { updateMany: quizWrite },
      },
    );
    await expect(service.publishGrades({ isPublished: false })).rejects.toThrow(
      stop,
    );
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        examType: { $in: ['coursework', 'midterm', 'final'] },
      }),
    );
    expect(quizWrite).not.toHaveBeenCalled();
  });
  it('enforces tuition holds for grades and quizzes, and restores access after removal', async () => {
    const profile = {
      level: '3',
      studentCode: '250633',
      isBlocked: true,
      tuitionFeesStatus: 'unpaid',
    };
    const settings = { gradesSystemOpen: true, gradesLevelBasis: 'course' };
    const service = Object.assign(
      Object.create(GradesService.prototype) as GradesService,
      {
        systemSettingsModel: { findOne: () => Promise.resolve(settings) },
        studentProfileModel: {
          findOne: () => ({
            select: () => ({ lean: () => Promise.resolve(profile) }),
          }),
        },
        gradeModel: { find: jest.fn() },
      },
    );
    const studentId = '100000000000000000000001';
    const blocked = await service.getStudentResultsStatus(studentId);
    expect(blocked).toMatchObject({ isOpen: false, reason: 'tuition_blocked' });
    expect(await service.findStudentResults(studentId)).toEqual([]);
    expect(service['gradeModel'].find).not.toHaveBeenCalled();
    // The final result-row filter also enforces the hold before any override.
    const rows = [{ ...midterm, academicLevel: '1', grade: 15 }];
    expect(await service['visibleStudentRows'](studentId, rows)).toEqual([]);
    settings.gradesSystemOpen = false;
    expect(await service.getStudentResultsStatus(studentId)).toMatchObject({
      isOpen: false,
      reason: 'system_closed',
    });
    settings.gradesSystemOpen = true;
    profile.tuitionFeesStatus = 'paid';
    expect(await service.getStudentResultsStatus(studentId)).toMatchObject({
      isOpen: false,
      reason: 'student_blocked',
    });
    profile.isBlocked = false;
    for (const tuitionStatus of ['paid', 'exempt', 'unpaid']) {
      profile.tuitionFeesStatus = tuitionStatus;
      const unblocked = await service.getStudentResultsStatus(studentId);
      expect(unblocked.isOpen).toBe(true);
      expect(unblocked.visibilityVersion).not.toBe(blocked.visibilityVersion);
      expect(await service['visibleStudentRows'](studentId, rows)).toEqual(
        rows,
      );
    }
  });
  it('shows course 111 to an enrolled Level 3 student when course-level visibility allows Level 1', () => {
    const learner = { level: '3', studentCode: '250633' };
    const grade = {
      courseCode: '111',
      academicLevel: '1',
      examType: 'midterm',
    };
    const settings: GradeVisibilitySettings = {
      gradesPublishedLevels: ['1', '2'],
      gradesPublishedExamTypes: ['midterm'],
      gradesLevelBasis: 'student',
    };
    expect(isReleasedGradeVisible(settings, learner, grade)).toBe(false);
    expect(
      isReleasedGradeVisible(
        { ...settings, gradesLevelBasis: 'course' },
        learner,
        grade,
      ),
    ).toBe(true);
    expect(
      isReleasedGradeVisible(
        { ...settings, gradesLevelBasis: undefined },
        learner,
        grade,
      ),
    ).toBe(true);
    expect(
      isReleasedGradeVisible(
        {
          ...settings,
          gradesLevelBasis: 'course',
          gradesPublishedLevels: ['2'],
        },
        learner,
        grade,
      ),
    ).toBe(false);
  });
  it.each(['absent', 'banned'])(
    'returns zero with the original %s status for released course 111',
    async (status) => {
      const chain = (value: unknown) => {
        const query = {
          select: () => query,
          sort: () => query,
          lean: () => Promise.resolve(value),
        };
        return query;
      };
      const service = Object.assign(
        Object.create(GradesService.prototype) as GradesService,
        {
          gradeModel: { find: () => chain([]) },
          systemSettingsModel: {
            findOne: () =>
              Promise.resolve({
                gradesSystemOpen: true,
                gradesLevelBasis: 'course',
                gradesPublishedLevels: ['1'],
                gradesPublishedExamTypes: ['midterm'],
              }),
          },
          studentProfileModel: {
            findOne: () => chain({ level: '3', studentCode: '250633' }),
          },
          courseModel: {
            find: () => chain([{ code: '111', academicLevel: '1' }]),
          },
        },
      );
      jest.spyOn(service, 'controlReleases', 'get').mockReturnValue({
        managedScopes: () => Promise.resolve(new Set()),
        studentMarks: () =>
          Promise.resolve([
            {
              courseCode: '111',
              examType: 'midterm',
              status,
              grade: 17,
              maxGrade: 20,
            },
          ]),
      } as never);
      const gate = await service.getStudentResultsStatus(
        '100000000000000000000001',
      );
      expect(gate.isOpen).toBe(true);
      const rows = await service.findStudentResults('100000000000000000000001');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        courseCode: '111',
        status,
        grade: 0,
        percentage: 0,
        academicLevel: '1',
      });
    },
  );
  it('does not let a grade writer publish or withdraw through a single-grade payload', async () => {
    const saveGrade = jest.fn();
    const update = jest.fn();
    const controller = new GradesController({
      saveGrade,
      update,
    } as unknown as GradesService);
    const editor = {
      role: 'staff',
      permissions: [PERMISSIONS.GRADES_WRITE],
    } as Parameters<GradesController['saveGrade']>[1];
    for (const isPublished of [true, false]) {
      await expect(
        controller.saveGrade({ isPublished } as never, editor),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        controller.update('synthetic', { isPublished }, editor),
      ).rejects.toThrow(ForbiddenException);
    }
    expect(saveGrade).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    await controller.saveGrade({} as never, editor);
    expect(saveGrade).toHaveBeenCalledTimes(1);
  });
  it('returns only enabled exam rows and the authorized final aggregate, without coursework details', async () => {
    const chain = (value: unknown) => {
      const query = {
        select: () => query,
        sort: () => query,
        lean: () => Promise.resolve(value),
      };
      return query;
    };
    const studentId = '100000000000000000000001';
    const settings = {
      gradesPublishedExamTypes: ['final'],
      gradesPublishedLevels: ['1'],
    };
    const service = Object.assign(
      Object.create(GradesService.prototype) as GradesService,
      {
        gradeModel: { find: () => chain([]) },
        systemSettingsModel: { findOne: () => Promise.resolve(settings) },
        studentProfileModel: { findOne: () => chain(student) },
        courseModel: {
          find: () => chain([{ code: 'CS101', academicLevel: '1' }]),
        },
        releaseStoreFixture: {
          managedScopes: () => Promise.resolve(new Set()),
          studentMarks: () =>
            Promise.resolve([
              {
                ...midterm,
                status: 'absent',
                grade: null,
                academicYear: '2026-2027',
                semester: 'first',
              },
              {
                courseCode: 'CS101',
                examType: 'coursework',
                status: 'present',
                grade: 17,
              },
              {
                courseCode: 'CS101',
                examType: 'final',
                status: 'present',
                grade: 55,
                officialResult: {
                  official: true,
                  total: 72,
                  components: [{ key: 'coursework', value: 17 }],
                },
              },
            ]),
        },
      },
    );
    jest
      .spyOn(service, 'controlReleases', 'get')
      .mockReturnValue(service.releaseStoreFixture as never);
    jest.spyOn(service, 'getStudentResultsStatus').mockResolvedValue({
      isOpen: true,
      studentLevel: '1',
      isLevelPublished: true,
    });
    const results = await service.findStudentResults(studentId);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      examType: 'final',
      grade: 55,
      status: 'present',
    });
    expect(results[0]).toHaveProperty('officialResult.total', 72);
    expect(results[0]).not.toHaveProperty('officialResult.components');
    settings.gradesPublishedExamTypes = ['midterm', 'final'];
    const both = await service.findStudentResults(studentId);
    expect(both.map((row) => row.status)).toEqual(['absent', 'present']);
    expect(
      both.find((row) => row.examType === 'midterm')?.letterGrade,
    ).toBeUndefined();
    expect(both.some((row) => row.examType === 'coursework')).toBe(false);
  });
  it('keeps existing published results visible with old settings', () => {
    expect(isReleasedGradeVisible({}, student, midterm)).toBe(true);
  });
  it('supports a single course/student exception to a globally hidden component', () => {
    const settings: GradeVisibilitySettings = {
      gradesPublishedExamTypes: ['final'],
      gradesVisibilityRules: [
        {
          courseCode: 'cs101',
          studentCode: '260001',
          examType: 'midterm',
          isVisible: true,
        },
      ],
    };
    expect(isReleasedGradeVisible(settings, student, midterm)).toBe(true);
    expect(
      isReleasedGradeVisible(
        settings,
        { ...student, studentCode: '260002' },
        midterm,
      ),
    ).toBe(false);
    expect(
      isReleasedGradeVisible(settings, student, {
        ...midterm,
        courseCode: 'CS102',
      }),
    ).toBe(false);
    expect(
      isReleasedGradeVisible(settings, student, {
        ...midterm,
        examType: 'final',
      }),
    ).toBe(true);
    expect(
      isReleasedGradeVisible(
        { ...settings, gradesSystemOpen: false },
        student,
        midterm,
      ),
    ).toBe(false);
    expect(
      isReleasedGradeVisible(
        { ...settings, gradesPublishedLevels: ['2'] },
        student,
        midterm,
      ),
    ).toBe(false);
  });
  it('opens exactly at the start and closes exactly at the end, including exceptions', () => {
    const settings = {
      gradesOpenAt: '2026-11-13T10:00:00Z',
      gradesCloseAt: '2026-11-13T11:00:00Z',
    };
    expect(
      isReleasedGradeVisible(
        settings,
        student,
        midterm,
        Date.parse(settings.gradesOpenAt) - 1,
      ),
    ).toBe(false);
    expect(
      isReleasedGradeVisible(
        settings,
        student,
        midterm,
        Date.parse(settings.gradesOpenAt),
      ),
    ).toBe(true);
    expect(
      isReleasedGradeVisible(
        settings,
        student,
        midterm,
        Date.parse(settings.gradesCloseAt),
      ),
    ).toBe(false);
  });
  it('uses the last matching rule without leaking a different component', () => {
    const settings: GradeVisibilitySettings = {
      gradesVisibilityRules: [
        { courseCode: 'CS101', isVisible: false },
        {
          studentCode: student.studentCode,
          examType: 'midterm',
          isVisible: true,
        },
      ],
    };
    expect(isReleasedGradeVisible(settings, student, midterm)).toBe(true);
    expect(
      isReleasedGradeVisible(settings, student, {
        ...midterm,
        examType: 'final',
      }),
    ).toBe(false);
  });
  it.each([
    ['updateSettings', PERMISSIONS.GRADES_VISIBILITY_MANAGE],
    ['publishGrades', PERMISSIONS.GRADES_PUBLISH],
    ['previewRelease', PERMISSIONS.GRADES_PUBLISH],
  ] as const)(
    'protects %s separately from grade editing',
    (method, permission) => {
      let permissions: string[] = [PERMISSIONS.GRADES_WRITE];
      const context = {
        // Metadata belongs to the original method, rather than a bound wrapper.
        getHandler: () => Reflect.get(GradesController.prototype, method),
        getClass: () => GradesController,
        switchToHttp: () => ({
          getRequest: () => ({ user: { role: 'staff', permissions } }),
        }),
      } as ExecutionContext;
      const guard = new PermissionsGuard(new Reflector());
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
      permissions = [permission];
      if (method === 'updateSettings') {
        expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
        permissions.push(PERMISSIONS.CONTROL_SCOPE_ALL);
      }
      expect(guard.canActivate(context)).toBe(true);
      permissions = [];
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    },
  );
  it('rejects invalid dates, levels and excessive rules; allows explicit schedule clearing', async () => {
    expect(
      await validate(
        plainToInstance(UpdateGradesSettingsDto, {
          gradesOpenAt: null,
          gradesCloseAt: null,
        }),
      ),
    ).toHaveLength(0);
    for (const input of [
      { gradesPublishedExamTypes: ['quiz'] },
      { gradesVisibilityRules: [{ examType: 'quiz', isVisible: true }] },
      { gradesOpenAt: 'invalid' },
      { gradesPublishedLevels: ['5'] },
      { gradesSystemOpen: null },
      { gradesLevelBasis: null },
      { gradesPublishedLevels: null },
      { gradesPublishedLevels: ['1', '1'] },
      { gradesPublishedExamTypes: null },
      { gradesVisibilityRules: null },
      {
        gradesVisibilityRules: Array.from({ length: 201 }, () => ({
          courseCode: 'CS101',
          isVisible: true,
        })),
      },
    ]) {
      expect(
        (await validate(plainToInstance(UpdateGradesSettingsDto, input)))
          .length,
      ).toBeGreaterThan(0);
    }
  });
  it('validates the merged schedule and actually clears stored dates', async () => {
    const settings = {
      gradesOpenAt: new Date('2026-11-13T10:00:00Z'),
      gradesCloseAt: new Date('2026-11-13T11:00:00Z'),
      save: jest.fn(),
    };
    const service = Object.assign(
      Object.create(GradesService.prototype) as GradesService,
      {
        systemSettingsModel: { findOne: jest.fn().mockResolvedValue(settings) },
      },
    );
    await expect(
      service.updateGradesSettings({ gradesOpenAt: '2026-11-13T12:00:00Z' }),
    ).rejects.toThrow(BadRequestException);
    await service.updateGradesSettings({
      gradesOpenAt: null,
      gradesCloseAt: null,
    });
    expect(settings.gradesOpenAt).toBeUndefined();
    expect(settings.gradesCloseAt).toBeUndefined();
    expect(settings.save).toHaveBeenCalledTimes(1);
  });
});
