import { PERMISSIONS } from '@student-portal/shared';
import mongoose from 'mongoose';
import type { Connection, Model } from 'mongoose';
import type { AuthenticatedUser } from '../../src/modules/auth/types/authenticated-request';
import {
  ControlPetition,
  ControlPetitionSchema,
} from '../../src/modules/control/schemas/control-petition.schema';
import { ControlAccessService } from '../../src/modules/control/services/control-access.service';
import { ControlPetitionNotificationsService } from '../../src/modules/control/services/control-petition-notifications.service';

const { Types } = mongoose;

describe('Control petition inbox against MongoDB', () => {
  let connection: Connection;
  let model: Model<ControlPetition>;
  const collection = `control_inbox_fixture_${new Types.ObjectId().toHexString()}`;
  const memberId = new Types.ObjectId();
  const targetCourse = new Types.ObjectId();
  const outsideCourse = new Types.ObjectId();

  beforeAll(async () => {
    const uri = new URL(
      process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27023/control-e2e',
    );
    if (
      uri.protocol !== 'mongodb:' ||
      !['localhost', '127.0.0.1'].includes(uri.hostname) ||
      uri.pathname !== '/control-e2e' ||
      uri.username ||
      uri.password ||
      uri.search
    )
      throw new Error('Isolated control-e2e database required');
    connection = await mongoose
      .createConnection(uri.toString(), {
        autoIndex: false,
        serverSelectionTimeoutMS: 3000,
      })
      .asPromise();
    model = connection.model<ControlPetition>(
      ControlPetition.name,
      ControlPetitionSchema,
      collection,
    );
  });

  afterAll(async () => {
    if (!connection) return;
    try {
      const receipts = connection.db!.collection<{ _id: string }>(
        'control_petition_notification_reads',
      );
      await receipts.deleteMany({
        _id: { $regex: `^${memberId.toHexString()}:` },
      });
      if (await connection.db!.listCollections({ name: collection }).hasNext())
        await connection.dropCollection(collection);
    } finally {
      await connection.close();
    }
  });

  it('keeps both events in the inbox and pages new scoped events without replaying a read receipt', async () => {
    const access = new ControlAccessService({} as never, {} as never);
    jest
      .spyOn(access, 'petitionScope')
      .mockResolvedValue({ courseId: targetCourse });
    const service = new ControlPetitionNotificationsService(model, access);
    const user = {
      _id: String(memberId),
      role: 'staff',
      permissions: [
        PERMISSIONS.CONTROL_ACCESS,
        PERMISSIONS.CONTROL_PETITIONS_APPROVE,
        PERMISSIONS.CONTROL_PETITIONS_CREATE,
      ],
    } as AuthenticatedUser;
    const first = new Types.ObjectId();
    const own = new Types.ObjectId();
    const date = new Date('2026-11-29T12:30:00Z');
    const base = {
      courseCode: 'CS101',
      academicYear: '2026-2027',
      semester: 'first' as const,
      status: 'APPROVED' as const,
      requestedAt: date,
      reviewedAt: date,
      requesterSeenAt: null,
    };
    await model.collection.insertMany([
      {
        ...base,
        _id: first,
        requestedBy: new Types.ObjectId(),
        courseId: targetCourse,
      },
      { ...base, _id: own, requestedBy: memberId, courseId: targetCourse },
      { ...base, requestedBy: new Types.ObjectId(), courseId: outsideCourse },
    ]);

    const inbox = await service.list(user, {});
    expect(inbox.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          petitionId: String(first),
          kind: 'submitted',
          read: false,
        }),
        expect.objectContaining({
          petitionId: String(own),
          kind: 'decided',
          read: false,
        }),
      ]),
    );
    expect(inbox.items).toHaveLength(2);
    expect(inbox).toMatchObject({ unreadCount: 2, total: 2 });
    await service.markRead(user, {
      petitionId: String(first),
      kind: 'submitted',
    });
    expect(await service.list(user, { read: 'unread' })).toMatchObject({
      unreadCount: 1,
      total: 2,
    });

    const second = new Types.ObjectId();
    await model.collection.insertOne({
      ...base,
      requestedAt: new Date(date.getTime() + 1),
      _id: second,
      requestedBy: new Types.ObjectId(),
      courseId: targetCourse,
    });
    const updates = await service.list(user, { after: inbox.latestCursor });
    expect(updates.items).toEqual([
      expect.objectContaining({
        petitionId: String(second),
        kind: 'submitted',
      }),
    ]);
    expect(
      await service.list(user, { after: updates.latestCursor }),
    ).toMatchObject({ items: [] });
  });
});
