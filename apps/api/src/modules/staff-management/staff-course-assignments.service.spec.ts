import { Types, type ClientSession } from 'mongoose';
import { StaffCourseAssignmentsService } from './staff-course-assignments.service';
import { courseStaffFilter } from '../courses/utils/course-staff.util';

const session = {} as ClientSession;
const staffId = new Types.ObjectId();
const colleagueId = new Types.ObjectId();
const courseId = new Types.ObjectId();
const staff = {
  _id: staffId,
  name: 'Doctor',
  nameAr: 'أستاذ',
  role: 'staff',
  staffType: 'doctor',
  titlePrefix: 'prof',
};
function setup(rows: Record<string, unknown>[]) {
  const courses = {
    find: jest.fn(() => ({
      select: jest.fn(() => ({
        session: jest.fn(() => ({ lean: jest.fn().mockResolvedValue(rows) })),
      })),
    })),
    updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
  };
  return {
    courses,
    service: new StaffCourseAssignmentsService(courses as never),
  };
}

describe('staff course assignments', () => {
  it.each([undefined, String(staffId)])(
    'paginates minimal form course data for %s',
    async (target) => {
      const rows = [{ _id: courseId, code: 'CS101', name: 'Course' }];
      const query = {
        select: jest.fn().mockReturnThis(),
        sort: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(rows),
      };
      const courses = {
        find: jest.fn().mockReturnValue(query),
        countDocuments: jest.fn().mockResolvedValue(101),
      };
      const service = new StaffCourseAssignmentsService(courses as never);
      expect(await service.list({ page: 2, limit: 100 }, target)).toEqual({
        items: rows,
        totalPages: 2,
      });
      expect(courses.find).toHaveBeenCalledWith(
        target ? courseStaffFilter(target) : {},
      );
      expect(query.select).toHaveBeenCalledWith(
        '_id code name nameAr nameEn level academicLevel semester curricula isActive',
      );
      expect(query.skip).toHaveBeenCalledWith(100);
      expect(query.limit).toHaveBeenCalledWith(100);
    },
  );
  it('adds a doctor and keeps the existing colleague and legacy assistant', async () => {
    const { service, courses } = setup([
      {
        _id: courseId,
        doctorId: colleagueId,
        doctorName: 'Colleague',
        teachingAssistantId: colleagueId,
      },
    ]);
    await service.sync(staff, [String(courseId)], session);
    expect(courses.updateOne).toHaveBeenCalledWith(
      { _id: courseId },
      expect.objectContaining({
        $set: expect.objectContaining({
          doctorIds: [colleagueId, staffId],
          doctorName: 'Colleague / Doctor',
          doctors: expect.arrayContaining([
            expect.objectContaining({ _id: staffId, titlePrefix: 'prof' }),
          ]),
          teachingAssistantIds: [colleagueId],
        }),
      }),
      { session },
    );
  });
  it('removes only the target staff member when clearing assigned courses', async () => {
    const { service, courses } = setup([
      {
        _id: courseId,
        doctorId: staffId,
        doctorIds: [staffId, colleagueId],
        doctors: [
          { _id: staffId, name: 'Doctor' },
          { _id: colleagueId, name: 'Colleague' },
        ],
      },
    ]);
    await service.sync(staff, [], session);
    expect(courses.updateOne.mock.calls[0][1].$set).toMatchObject({
      doctorIds: [colleagueId],
      doctorId: colleagueId,
    });
  });
  it('moves a changed teaching role between assignment arrays without retaining stale doctor access', async () => {
    const { service, courses } = setup([
      {
        _id: courseId,
        doctorId: staffId,
        doctorIds: [staffId],
        doctors: [{ _id: staffId, name: 'Doctor' }],
      },
    ]);
    await service.sync(
      { ...staff, staffType: 'assistant_lecturer' },
      [String(courseId)],
      session,
    );
    expect(courses.updateOne.mock.calls[0][1].$set).toMatchObject({
      doctorIds: [],
      doctorId: null,
      teachingAssistantIds: [staffId],
    });
  });
  it('rejects missing courses before writing assignments', async () => {
    const { service, courses } = setup([]);
    await expect(
      service.sync(staff, [String(courseId)], session),
    ).rejects.toThrow('do not exist');
    expect(courses.updateOne).not.toHaveBeenCalled();
  });
  it.each([0, 1, 2])(
    'allows a doctor to join a course with %i existing doctors',
    async (count) => {
      const existing = Array.from(
        { length: count },
        () => new Types.ObjectId(),
      );
      const { service, courses } = setup([
        { _id: courseId, doctorIds: existing },
      ]);
      await service.sync(staff, [String(courseId)], session);
      expect(courses.updateOne.mock.calls[0][1].$set.doctorIds).toEqual([
        ...existing,
        staffId,
      ]);
    },
  );
  it('allows refreshing an existing assignment on a course with three doctors', async () => {
    const existing = [colleagueId, new Types.ObjectId(), staffId];
    const { service, courses } = setup([
      { _id: courseId, doctorIds: existing },
    ]);
    await service.sync(staff, [String(courseId)], session);
    expect(courses.updateOne.mock.calls[0][1].$set.doctorIds).toEqual(existing);
  });
  it('allows an empty course selection for a new staff member', async () => {
    const { service, courses } = setup([]);
    await expect(service.sync(staff, [], session)).resolves.toBeUndefined();
    expect(courses.updateOne).not.toHaveBeenCalled();
  });
  it('rejects nonteaching assignment and a fourth doctor', async () => {
    const { service, courses } = setup([
      {
        _id: courseId,
        doctorIds: [colleagueId, new Types.ObjectId(), new Types.ObjectId()],
      },
    ]);
    await expect(
      service.sync(
        { ...staff, staffType: 'administrative' },
        [String(courseId)],
        session,
      ),
    ).rejects.toThrow('teaching staff');
    await expect(
      service.sync(staff, [String(courseId)], session),
    ).rejects.toThrow('at most 3');
    expect(courses.updateOne).not.toHaveBeenCalled();
  });
});
