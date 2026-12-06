import { Types } from 'mongoose';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { courseStaffFilter } from './utils/course-staff.util';
import { CoursesService } from './courses.service';

describe('CoursesService Unit Tests', () => {
  let service: CoursesService;

  const mockCourseModel: any = jest.fn();
  const mockCourseMaterialModel: any = {
    find: jest.fn().mockReturnValue({
      sort: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([]),
      }),
    }),
    findById: jest.fn(),
    create: jest.fn(),
  };
  const mockCourseRegistrationModel: any = {};
  const mockStudentProfileModel: any = {};
  const mockUserModel: any = {};
  const mockConfigService: any = {
    get: jest.fn().mockReturnValue('http://localhost:4000'),
  };

  const doctorId = new Types.ObjectId().toString();
  const studentUserId = new Types.ObjectId().toString();
  const courseId = new Types.ObjectId().toString();

  beforeEach(() => {
    jest.clearAllMocks();

    mockCourseModel.findOne = jest.fn();
    mockCourseModel.find = jest.fn();
    mockCourseModel.aggregate = jest.fn();
    mockCourseModel.findById = jest.fn();
    mockCourseModel.countDocuments = jest.fn();
    mockCourseRegistrationModel.findOne = jest.fn();
    mockCourseRegistrationModel.find = jest.fn().mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([]),
      }),
    });
    mockStudentProfileModel.findOne = jest.fn();
    mockUserModel.findById = jest.fn();
    mockUserModel.find = jest.fn().mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([]),
      }),
    });

    service = new CoursesService(
      mockCourseModel,
      mockCourseMaterialModel,
      mockCourseRegistrationModel,
      mockStudentProfileModel,
      mockUserModel,
      mockConfigService,
    );
  });

  describe('create()', () => {
    it('throws ConflictException if course code already exists', async () => {
      mockCourseModel.findOne.mockResolvedValue({
        _id: new Types.ObjectId(),
        code: 'CS101',
      });

      await expect(
        service.create({
          code: 'CS101',
          name: 'Computer Science',
          level: '1',
          semester: 'first',
          creditHours: 3,
        } as any),
      ).rejects.toThrow(ConflictException);
    });

    it('creates course and assigns doctor metadata if doctorId is provided', async () => {
      mockCourseModel.findOne.mockResolvedValue(null);
      mockUserModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([
            {
              _id: new Types.ObjectId(doctorId),
              name: 'Dr. Youssef',
              nameAr: 'د. يوسف',
            },
          ]),
        }),
      });

      const savedCourse = {
        _id: new Types.ObjectId(),
        code: 'CS101',
        doctorName: 'Dr. Youssef',
        doctorNameAr: 'د. يوسف',
      };

      function MockCourseInstance(this: any, data: any) {
        Object.assign(this, data);
        this.save = jest.fn().mockResolvedValue(savedCourse);
      }
      mockCourseModel.mockImplementation(MockCourseInstance);

      const result = await service.create({
        code: 'cs101',
        name: 'Computer Science',
        level: '1',
        semester: 'first',
        creditHours: 3,
        doctorId,
      } as any);

      expect(result).toBe(savedCourse);
    });
  });

  describe('optional doctor assignments', () => {
    it.each([0, 1, 2, 3])(
      'persists all %i doctors when creating and updating a course',
      async (count) => {
        const doctorIds = Array.from(
          { length: count },
          () => new Types.ObjectId(),
        );
        const users = doctorIds.map((_id) => ({ _id, name: 'Doctor' }));
        mockCourseModel.findOne.mockResolvedValue(null);
        mockUserModel.find = jest.fn().mockReturnValue({
          select: jest
            .fn()
            .mockReturnValue({ lean: jest.fn().mockResolvedValue(users) }),
        });
        mockCourseModel.mockImplementation(function (this: any, data: any) {
          Object.assign(this, data);
          this.save = jest.fn().mockResolvedValue(data);
        });
        const dto = {
          name: 'Course',
          nameAr: 'Course',
          nameEn: 'Course',
          code: 'TEST',
          level: '1' as const,
          semester: 'first' as const,
          doctorIds: doctorIds.map(String),
        };
        await expect(service.create(dto)).resolves.toMatchObject({ doctorIds });
        jest
          .spyOn(service, 'findOne')
          .mockResolvedValue({ code: 'TEST' } as never);
        mockCourseModel.findByIdAndUpdate = jest
          .fn()
          .mockResolvedValue({ _id: courseId });
        await service.update(courseId, { doctorIds: doctorIds.map(String) });
        expect(mockCourseModel.findByIdAndUpdate).toHaveBeenCalledWith(
          courseId,
          expect.objectContaining({
            $set: expect.objectContaining({ doctorIds }),
          }),
          { new: true },
        );
        jest.restoreAllMocks();
      },
    );
  });

  describe('findDoctorCourses()', () => {
    it('returns active courses assigned to the specified doctor ID', async () => {
      const assignedCourses = [
        {
          _id: new Types.ObjectId(),
          code: 'CS101',
          doctorId: new Types.ObjectId(doctorId),
          isActive: true,
        },
        {
          _id: new Types.ObjectId(),
          code: 'CS102',
          doctorId: new Types.ObjectId(doctorId),
          isActive: true,
        },
      ];

      mockCourseModel.find.mockReturnValue({
        lean: jest.fn().mockResolvedValue(assignedCourses),
      });
      mockCourseRegistrationModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest
            .fn()
            .mockResolvedValue([{ courses: ['CS101'], status: 'approved' }]),
        }),
      });

      const result = await service.findDoctorCourses(doctorId);
      expect(result).toEqual([
        { ...assignedCourses[0], enrolledStudentsCount: 1 },
        { ...assignedCourses[1], enrolledStudentsCount: 0 },
      ]);
      expect(mockCourseModel.find).toHaveBeenCalledWith({
        ...courseStaffFilter(doctorId),
        isActive: true,
      });
    });
  });

  describe('getStudentSyllabi()', () => {
    it('returns only the registered course cards and scopes the registration to the current period', async () => {
      mockStudentProfileModel.findOne.mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue({
          level: '2',
          department: 'BIS',
          semester: 'first',
          academicYear: '2026-2027',
        }),
      });

      mockCourseRegistrationModel.findOne.mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue({
          courses: ['cs101', 'CS101'],
        }),
      });

      const registeredCourse = {
        _id: new Types.ObjectId(),
        code: 'CS101',
        doctorId,
        name: 'CS 101',
        hasSyllabus: true,
      };

      mockCourseModel.aggregate.mockReturnValue({
        exec: jest.fn().mockResolvedValue([registeredCourse]),
      });

      const result = await service.getStudentSyllabi(studentUserId);

      expect(
        mockStudentProfileModel.findOne.mock.results[0].value.select,
      ).toHaveBeenCalledWith('level department semester academicYear');
      expect(
        mockCourseRegistrationModel.findOne.mock.results[0].value.select,
      ).toHaveBeenCalledWith('courses');
      expect(mockCourseRegistrationModel.findOne).toHaveBeenCalledWith({
        studentId: new Types.ObjectId(studentUserId),
        status: 'approved',
        academicYear: '2026-2027',
        semester: 'first',
      });
      expect(mockCourseModel.aggregate.mock.calls[0][0][0]).toEqual({
        $match: { code: { $in: ['CS101'] }, isActive: true },
      });

      expect(result.studentLevel).toBe('2');
      expect(result.registeredCount).toBe(1);
      expect(result.registeredCourses[0].code).toBe('CS101');
      expect(result.registeredCourses[0].isRegistered).toBe(true);
      expect(result.registeredCourses[0].syllabusPdfUrl).toBe(
        `/api/courses/${registeredCourse._id.toHexString()}/syllabus/download`,
      );
      expect(result.registeredCourses[0]).not.toHaveProperty('doctorId');
      expect(result.availableLevelCourses).toEqual([]);
      expect(mockCourseModel.find).not.toHaveBeenCalled();
      expect(mockUserModel.find).toHaveBeenCalledTimes(1);
      expect(mockUserModel.find).toHaveBeenCalledWith({
        _id: { $in: [new Types.ObjectId(doctorId)] },
      });
    });
  });

  describe('downloadSyllabus()', () => {
    it('keeps permission-protected PDF downloads out of shared caches', async () => {
      mockCourseModel.findById.mockReturnValue({
        select: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({
            code: 'CS101',
            syllabusPdfData: Buffer.from('test PDF').toString('base64'),
          }),
        }),
      });
      const response = { setHeader: jest.fn(), send: jest.fn() };

      await service.downloadSyllabus(courseId, response, { role: 'admin' });

      expect(response.setHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'private, no-store',
      );
      expect(response.send).toHaveBeenCalledWith(Buffer.from('test PDF'));
    });
  });

  describe('findOne()', () => {
    it('throws NotFoundException if course is not found', async () => {
      mockCourseModel.findById.mockResolvedValue(null);

      await expect(service.findOne(courseId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('getCourseEnrollmentsCount()', () => {
    it('returns the enrolled students count for a course in a given term', async () => {
      mockCourseModel.findById.mockResolvedValue({
        _id: new Types.ObjectId(courseId),
        code: 'CS101',
        name: 'Computer Science',
      });
      mockCourseRegistrationModel.countDocuments = jest
        .fn()
        .mockResolvedValue(42);

      const result = await service.getCourseEnrollmentsCount(courseId, {
        academicYear: '2026-2027',
        semester: 'first',
      });

      expect(result.courseCode).toBe('CS101');
      expect(result.enrolledCount).toBe(42);
      expect(mockCourseRegistrationModel.countDocuments).toHaveBeenCalledWith({
        courses: { $in: ['CS101', 'CS101', 'cs101'] },
        academicYear: '2026-2027',
        semester: 'first',
      });
    });
  });

  describe('resetCourseEnrollments()', () => {
    it('returns resetCount 0 if no matching registrations are found', async () => {
      mockCourseModel.findById.mockResolvedValue({
        _id: new Types.ObjectId(courseId),
        code: 'CS101',
        name: 'Computer Science',
        creditHours: 3,
      });
      mockCourseRegistrationModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([]),
        }),
      });
      mockCourseRegistrationModel.bulkWrite = jest.fn();

      const result = await service.resetCourseEnrollments(courseId, {
        academicYear: '2026-2027',
        semester: 'first',
      });

      expect(result.success).toBe(true);
      expect(result.resetCount).toBe(0);
      expect(mockCourseRegistrationModel.bulkWrite).not.toHaveBeenCalled();
    });

    it('removes the course from registrations and decrements credit hours', async () => {
      const targetCourseId = new Types.ObjectId(courseId);
      mockCourseModel.findById.mockResolvedValue({
        _id: targetCourseId,
        code: 'CS101',
        name: 'Computer Science',
        creditHours: 3,
      });
      mockCourseRegistrationModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([
            {
              _id: new Types.ObjectId(),
              courses: ['CS101', 'MATH101'],
              totalCreditHours: 6,
              source: 'manual',
            },
            {
              _id: new Types.ObjectId(),
              courses: ['CS101'],
              totalCreditHours: 3,
              source: 'system',
            },
          ]),
        }),
      });
      mockCourseRegistrationModel.bulkWrite = jest
        .fn()
        .mockResolvedValue({ ok: 1 });

      const result = await service.resetCourseEnrollments(courseId, {
        academicYear: '2026-2027',
        semester: 'first',
      });

      expect(result.success).toBe(true);
      expect(result.resetCount).toBe(2);
      expect(mockCourseRegistrationModel.bulkWrite).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            updateOne: expect.objectContaining({
              update: expect.objectContaining({
                $pull: { courses: { $in: ['CS101', 'CS101', 'cs101'] } },
                $set: { totalCreditHours: 3 },
              }),
            }),
          }),
          expect.objectContaining({
            deleteOne: expect.any(Object),
          }),
        ]),
        { ordered: false },
      );
    });
  });

  describe('updateCourseStaffAccess()', () => {
    it.each([false, true])(
      'saves the grant and permissions together for attendance-only assignment %s',
      async (attendanceOnly) => {
        const taId = new Types.ObjectId();
        const docId = new Types.ObjectId(doctorId);
        const targetCourseId = new Types.ObjectId(courseId);
        const rev = new Date('2026-11-28T00:00:00.000Z');
        let currentGradeIds: Types.ObjectId[] = [];
        const session = {};
        if (attendanceOnly) {
          Object.assign(service, {
            attendanceAssignments: {
              find: jest.fn(() => ({
                select: () => ({
                  session: () => ({
                    lean: () =>
                      Promise.resolve([{ staffId: taId, courseCode: 'CS101' }]),
                  }),
                }),
              })),
            },
          });
        }
        mockCourseModel.db = {
          transaction: jest.fn(
            async (work: (session: object) => Promise<unknown>) =>
              work(session),
          ),
        };

        mockCourseModel.findById = jest.fn(() => ({
          select: jest.fn(() => {
            const course = {
              code: 'CS101',
              _id: targetCourseId,
              doctorIds: [docId],
              teachingAssistantIds: attendanceOnly ? [] : [taId],
              contentSupervisorId: docId,
              gradeEntryStaffIds: currentGradeIds,
              toObject: () => ({
                _id: targetCourseId,
                doctorIds: [docId],
                teachingAssistantIds: attendanceOnly ? [] : [taId],
              }),
              get: (k: string) => (k === 'updatedAt' ? rev : undefined),
            };
            return Object.assign(Promise.resolve(course), {
              session: jest.fn().mockResolvedValue(course),
            });
          }),
        }));
        mockCourseModel.updateOne = jest.fn(
          (
            _filter: unknown,
            update: { $set?: { gradeEntryStaffIds?: string[] } },
          ) => {
            currentGradeIds = (update.$set?.gradeEntryStaffIds ?? []).map(
              (id) => new Types.ObjectId(id),
            );
            return Promise.resolve({ matchedCount: 1 });
          },
        );
        mockCourseModel.exists = jest.fn(() => ({
          session: () => ({
            lean: () =>
              Promise.resolve(
                currentGradeIds.length > 0 ? { _id: targetCourseId } : null,
              ),
          }),
        }));
        mockUserModel.find = jest.fn(() => ({
          select: jest.fn(() => ({
            sort: () => ({
              lean: () =>
                Promise.resolve([
                  { _id: docId, name: 'Dr. A', staffType: 'doctor' },
                  {
                    _id: taId,
                    name: 'TA Omar',
                    staffType: 'teaching_assistant',
                  },
                ]),
            }),
            session: () => ({
              lean: () =>
                Promise.resolve([
                  { _id: docId, staffType: 'doctor', permissions: [] },
                  {
                    _id: taId,
                    staffType: 'teaching_assistant',
                    permissions: [],
                  },
                ]),
            }),
          })),
        }));
        mockUserModel.updateOne = jest
          .fn()
          .mockResolvedValue({ modifiedCount: 1 });

        const controlOfficer = {
          _id: new Types.ObjectId().toString(),
          role: 'staff' as const,
          staffType: 'control',
          name: 'Control Officer',
          permissions: ['control.access', 'control.staff_entry.manage'],
          mustChangePassword: false,
          tokenVersion: 1,
        };

        await expect(
          service.getCourseStaffAccess(courseId, controlOfficer),
        ).rejects.toBeInstanceOf(ForbiddenException);
        const globalManager = {
          ...controlOfficer,
          staffType: 'dean',
          permissions: [...controlOfficer.permissions, 'control.scope.all'],
        };

        const granted = await service.updateCourseStaffAccess(
          courseId,
          {
            gradeEntryStaffIds: [String(taId)],
            revision: rev.toISOString(),
          },
          globalManager,
        );

        expect(granted.canEditSupervisor).toBe(false);
        expect(granted.gradeEntryStaffIds).toEqual([String(taId)]);
        expect(
          granted.members.find((m) => m._id === String(docId))
            ?.isAutoAuthorizedDoctor,
        ).toBe(true);
        expect(mockUserModel.updateOne).toHaveBeenCalledWith(
          { _id: taId },
          expect.objectContaining({
            $inc: { controlGradeGrantRevision: 1 },
            $addToSet: {
              permissions: {
                $each: expect.arrayContaining([
                  'control.access',
                  'control.grades.enter',
                ]),
              },
            },
          }),
          { session },
        );

        // Closing grade entry revokes TA Control entry permissions when 0 courses remain
        await service.updateCourseStaffAccess(
          courseId,
          {
            gradeEntryStaffIds: [],
            revision: rev.toISOString(),
          },
          globalManager,
        );
        expect(mockUserModel.updateOne).toHaveBeenLastCalledWith(
          { _id: taId },
          expect.objectContaining({
            $pull: {
              permissions: {
                $in: expect.arrayContaining([
                  'control.access',
                  'control.grades.enter',
                ]),
              },
            },
          }),
          { session },
        );
        expect(mockCourseModel.db.transaction).toHaveBeenCalledTimes(2);
      },
    );
  });
});
