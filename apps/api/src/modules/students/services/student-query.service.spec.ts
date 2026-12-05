import { PERMISSIONS } from '@student-portal/shared';
import { Types } from 'mongoose';
import type { AuthenticatedUser } from '../../auth/types/authenticated-request';
import { StudentQueryService } from './student-query.service';

const staffId = new Types.ObjectId().toString();
const studentId = new Types.ObjectId();
const staff: AuthenticatedUser = {
  _id: staffId,
  name: 'Staff member',
  role: 'staff',
  permissions: [PERMISSIONS.STUDENTS_READ],
  mustChangePassword: false,
  tokenVersion: 0,
};

function selectedRows<T>(rows: T) {
  return { select: () => ({ lean: () => rows }) };
}

function makeService() {
  const profiles = {
    findOne: jest.fn().mockReturnValue({
      select: () => ({ populate: () => ({ lean: () => null }) }),
    }),
    find: jest.fn().mockReturnValue({
      read: () => ({
        select: () => ({
          populate: () => ({
            sort: () => ({
              skip: () => ({ limit: () => ({ lean: () => [] }) }),
            }),
          }),
          sort: () => ({ lean: () => ({ cursor: () => ({}) }) }),
        }),
      }),
    }),
    countDocuments: jest.fn().mockResolvedValue(0),
  };
  const registrations = { distinct: jest.fn().mockResolvedValue([studentId]) };
  const courses = { find: jest.fn().mockReturnValue(selectedRows([])) };
  const assignments = { find: jest.fn().mockReturnValue(selectedRows([])) };
  const users = { findById: jest.fn().mockReturnValue(selectedRows(null)) };
  const service = new StudentQueryService(
    profiles as never,
    registrations as never,
    {} as never,
    {} as never,
    {} as never,
    courses as never,
    assignments as never,
    users as never,
  );
  return { service, profiles, registrations, courses, assignments, users };
}

describe('student directory course visibility', () => {
  it('uses the roster for the search, count, Excel export and both detail lookups', async () => {
    const { service, profiles, courses, registrations } = makeService();
    const courseId = new Types.ObjectId();
    courses.find.mockReturnValue(
      selectedRows([{ _id: courseId, code: 'BIS101' }]),
    );
    const scope = { userId: { $in: [studentId] } };

    await service.findAll({ search: '240001' }, staff);
    expect(profiles.find).toHaveBeenCalledWith(
      expect.objectContaining({ ...scope, $or: expect.any(Array) }),
    );
    expect(profiles.countDocuments).toHaveBeenCalledWith(
      expect.objectContaining(scope),
    );
    await service.getExportCursor({}, staff);
    expect(profiles.find).toHaveBeenLastCalledWith(
      expect.objectContaining(scope),
    );
    const outsideId = new Types.ObjectId().toString();
    await expect(service.findById(outsideId, staff)).rejects.toHaveProperty(
      'status',
      404,
    );
    expect(profiles.findOne).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ ...scope, _id: outsideId }),
    );
    expect(profiles.findOne).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        ...scope,
        $or: expect.arrayContaining([{ studentCode: outsideId }]),
      }),
    );

    expect(registrations.distinct).toHaveBeenCalledWith('studentId', {
      status: { $in: ['approved', 'pending'] },
      $or: [
        {
          courses: {
            $in: expect.arrayContaining([String(courseId), 'BIS101', 'bis101']),
          },
        },
      ],
    });
  });

  it('keeps Control and term-specific staff assignments within their assigned terms', async () => {
    const { service, courses, assignments, registrations, users } =
      makeService();
    const courseId = new Types.ObjectId();
    courses.find
      .mockReturnValueOnce(selectedRows([]))
      .mockReturnValueOnce(selectedRows([{ _id: courseId, code: 'BIS101' }]));
    users.findById.mockReturnValue(
      selectedRows({
        controlCourseScopes: [
          {
            courseId: String(courseId),
            academicYear: '2026-2027',
            semester: 'first',
          },
        ],
      }),
    );
    assignments.find.mockReturnValue(
      selectedRows([
        { courseCode: 'BIS101', academicYear: '2025-2026', semester: 'second' },
      ]),
    );

    await expect(
      service.buildVisibilityFilter({ ...staff, staffType: 'control' }),
    ).resolves.toMatchObject({ userId: { $in: [studentId] } });
    expect(registrations.distinct).toHaveBeenCalledWith('studentId', {
      status: { $in: ['approved', 'pending'] },
      $or: [
        {
          academicYear: '2025-2026',
          semester: 'second',
          courses: {
            $in: expect.arrayContaining([String(courseId), 'BIS101']),
          },
        },
        {
          academicYear: '2026-2027',
          semester: 'first',
          courses: {
            $in: expect.arrayContaining([String(courseId), 'BIS101']),
          },
        },
      ],
    });
  });

  it('uses an empty roster for unassigned staff and bypasses course scope only for global readers', async () => {
    const { service, courses, registrations } = makeService();
    await expect(
      service.buildVisibilityFilter({ ...staff, staffType: 'administrative' }),
    ).resolves.toMatchObject({ userId: { $in: [] } });
    expect(registrations.distinct).not.toHaveBeenCalled();
    courses.find.mockClear();

    await expect(
      service.buildVisibilityFilter({
        ...staff,
        permissions: [PERMISSIONS.STUDENTS_READ_ALL],
      }),
    ).resolves.toEqual({ $and: [{ ministryStatus: { $ne: 'REJECTED' } }] });
    await expect(
      service.buildVisibilityFilter({
        ...staff,
        role: 'admin',
        permissions: [],
      }),
    ).resolves.toEqual({});
    expect(courses.find).not.toHaveBeenCalled();
  });
});
