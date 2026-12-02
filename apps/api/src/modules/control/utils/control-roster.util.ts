import type { ClientSession, Connection, Types } from 'mongoose';
import type { StudentProfile } from '../../students/schemas/student-profile.schema';

export async function getCancelledControlStudents(
  connection: Connection | undefined,
  studentIds: Types.ObjectId[],
  session?: ClientSession,
) {
  const rows = studentIds.length
    ? await connection?.db
        ?.collection<StudentProfile>(
          connection.models.StudentProfile?.collection.name ??
            'student_profiles',
        )
        .find(
          {
            userId: { $in: studentIds },
            officialEnrollmentStatus: 'CANCELLED',
          },
          { session, projection: { userId: 1 } },
        )
        .toArray()
    : [];
  return new Set((rows ?? []).map(({ userId }) => String(userId)));
}
