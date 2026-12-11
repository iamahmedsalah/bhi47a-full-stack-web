import type { ClientSession, Connection, Types } from 'mongoose';
import type { CourseRegistration } from '../schemas/course-registration.schema';

type Registration = CourseRegistration & { _id: Types.ObjectId };

export function controlRegistrations(connection: Connection) {
  return connection.db!.collection<Registration>(
    connection.models.CourseRegistration?.collection.name ??
      'course_registrations',
  );
}

export async function courseWithdrawalRequests(
  connection: Connection,
  scope: {
    courseId: Types.ObjectId;
    academicYear: string;
    semester: CourseRegistration['semester'];
  },
  session?: ClientSession,
  studentIds?: Types.ObjectId[],
) {
  const registrations = await controlRegistrations(connection)
    .find(
      {
        academicYear: scope.academicYear,
        semester: scope.semester,
        'controlWithdrawals.courseId': scope.courseId,
        ...(studentIds ? { studentId: { $in: studentIds } } : {}),
      },
      {
        session,
        projection: { studentId: 1, courses: 1, controlWithdrawals: 1 },
      },
    )
    .toArray();
  return registrations.flatMap(({ studentId, courses, controlWithdrawals }) => {
    const request = controlWithdrawals?.findLast(
      (entry) =>
        entry.courseId.equals(scope.courseId) && entry.state !== 'rejected',
    );
    if (!request || request.state === 'rejected') return [];
    if (
      request.state === 'approved' &&
      courses.some(
        (code) => code.toUpperCase() === request.courseCode.toUpperCase(),
      )
    )
      return [];
    return [{ ...request, state: request.state, studentId }];
  });
}
