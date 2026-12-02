import mongoose, { Types } from 'mongoose';
import type { Connection } from 'mongoose';
import { ControlReleaseStore } from '../src/modules/grades/control-release.store';

describe('Student result release reads', () => {
  let connection: Connection;
  const studentId = new Types.ObjectId();
  const otherStudentId = new Types.ObjectId();
  const active = new Types.ObjectId();
  const inactive = new Types.ObjectId();
  const scope = {
    courseId: new Types.ObjectId(),
    academicYear: '2026-2027',
    semester: 'first',
    component: 'midterm',
  };

  beforeAll(async () => {
    const uri = new URL(process.env.MONGODB_URI ?? '');
    if (
      uri.protocol !== 'mongodb:' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(uri.hostname) ||
      !/[-_]e2e$/.test(uri.pathname) ||
      uri.username ||
      uri.password ||
      uri.search
    )
      throw new Error('A local E2E MongoDB database is required');
    connection = await mongoose
      .createConnection(uri.href, {
        serverSelectionTimeoutMS: 3000,
      })
      .asPromise();
  });

  afterAll(async () => {
    if (!connection?.db) return;
    await connection.db
      .collection('control_releases')
      .deleteMany({ _id: { $in: [active, inactive] } });
    await connection.db
      .collection('control_release_pointers')
      .deleteMany({ releaseId: { $in: [active, inactive] } });
    await connection.close();
  });

  it('returns the current student mark only from the active release', async () => {
    const mark = (owner: Types.ObjectId, grade: number) => ({
      _id: new Types.ObjectId(),
      courseId: scope.courseId,
      studentId: owner,
      academicYear: scope.academicYear,
      semester: scope.semester,
      examType: 'midterm',
      status: 'approved',
      grade,
    });
    await connection.db!.collection('control_releases').insertMany([
      {
        _id: active,
        scope,
        marks: [mark(studentId, 23), mark(otherStudentId, 30)],
        results: [],
      },
      { _id: inactive, scope, marks: [mark(studentId, 9)], results: [] },
    ]);
    await connection.db!.collection('control_release_pointers').insertMany([
      { releaseId: active, active: true, scope },
      { releaseId: inactive, active: false, scope },
    ]);
    const store = new ControlReleaseStore(connection);
    const marks = await store.studentMarks(studentId);
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({
      studentId,
      grade: 23,
      releaseId: String(active),
      isPublished: true,
    });
    await expect(store.studentMarks(new Types.ObjectId())).resolves.toEqual([]);
  });
});
