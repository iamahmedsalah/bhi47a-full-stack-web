import { ConfigService } from '@nestjs/config';
import mongoose, { Types } from 'mongoose';
import type { Connection, Model } from 'mongoose';
import { randomBytes } from 'node:crypto';
import {
  AuthSessionSchema,
  AuthSessionStore,
  sessionDigest,
  type AuthSessionRecord,
  type SessionClaims,
} from '../src/modules/auth/services/auth-session-store.service';
import {
  UserSchema,
  type User,
} from '../src/modules/users/schemas/user.schema';
import { UsersService } from '../src/modules/users/users.service';

describe('active portal accounts (isolated MongoDB)', () => {
  let connection: Connection;
  let userModel: Model<User>;
  let sessions: Model<AuthSessionRecord>;
  let users: UsersService;
  const suffix = randomBytes(8).toString('hex');
  const ids = Array.from({ length: 350 }, () => new Types.ObjectId());
  const profileCollection = `realtime_profiles_${suffix}`;
  const profileCode = `P${suffix}`;

  beforeAll(async () => {
    const uri = process.env.MONGODB_URI ?? '';
    if (
      !/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/[^?]*(test|e2e)$/.test(uri)
    ) {
      throw new Error('Presence tests require an isolated localhost database');
    }
    connection = mongoose.createConnection(uri, {
      serverSelectionTimeoutMS: 3_000,
    });
    await connection.asPromise();
    userModel = connection.model<User>(
      'PresenceTestUser',
      UserSchema,
      `realtime_users_${suffix}`,
    );
    sessions = connection.model<AuthSessionRecord>(
      'AuthSession',
      AuthSessionSchema,
    );
    users = new UsersService(userModel);
    const now = Date.now();
    await userModel.collection.insertMany(
      ids.map((_id, index) => ({
        _id,
        name: `Account ${index}`,
        role: index === 0 ? 'admin' : 'student',
        studentCode: index === ids.length - 1 ? profileCode : undefined,
        isActive: true,
        tokenVersion: 0,
        lastActiveAt: new Date(now - index * 1000),
      })),
    );
    await connection
      .collection(profileCollection)
      .insertOne({ studentCode: profileCode, fullNameAr: 'اسم خارج أول صفحة' });

    const lastVisibleAt = new Date();
    await sessions.insertMany(
      ids.map((_id) => ({
        _id: randomBytes(32).toString('hex'),
        userId: String(_id),
        tokenVersion: 0,
        expiresAt: new Date(now + 3600_000),
        createdAt: new Date(now - 1000),
        lastVisibleAt,
      })),
    );
  });

  afterAll(async () => {
    await sessions?.deleteMany({ userId: { $in: ids.map(String) } });
    await userModel?.collection.drop();
    await connection?.collection(profileCollection).drop();
    await connection?.close();
  });

  it('counts all 350, pages deterministically and searches outside the first 200', async () => {
    const page = (cursor?: string) =>
      users.getActiveUsersForSessions(
        { cursor, status: 'online' },
        profileCollection,
      );
    const first = await page();
    expect(first.summary).toMatchObject({
      totalActive: 350,
      onlineNow: 350,
      onlineStudents: 349,
      onlineStaff: 1,
    });
    expect(first.items).toHaveLength(50);
    expect(first.nextCursor).toEqual(expect.any(String));
    const next = await page(first.nextCursor!);
    expect(next.items[0]._id).toEqual(ids[50]);
    expect(next.summary).toEqual(first.summary);

    const search = await users.getActiveUsersForSessions(
      { role: 'students', search: 'أول صفحة' },
      profileCollection,
    );
    expect(search.items.map(({ _id }) => _id)).toEqual([ids.at(-1)]);
    expect(search.summary).toEqual(first.summary);
    await expect(
      users.countActiveOnlineStudents([ids[0], ids[1]]),
    ).resolves.toBe(1);
  });

  it('deduplicates sessions and honors revocation and idle expiry without touching idle time', async () => {
    const userId = String(ids[1]);
    await sessions.updateOne(
      { userId },
      { $set: { lastVisibleAt: new Date() } },
    );
    const now = Math.floor(Date.now() / 1000);
    const claims: SessionClaims = {
      sub: userId,
      sid: randomBytes(32).toString('base64url'),
      tokenVersion: 0,
      iat: now,
      exp: now + 3600,
      iss: 'student-portal',
      aud: 'student-portal-web',
    };
    const store = new AuthSessionStore(sessions, new ConfigService());
    await store.register(claims);
    const key = sessionDigest(claims.sid!);
    const before = await sessions.findById(key).lean();
    await expect(store.recordPresence(claims, '')).resolves.toBe(true);
    await expect(store.recordPresence(claims, '')).resolves.toBe(false);
    expect((await sessions.findById(key).lean())?.idleExpiresAt).toEqual(
      before?.idleExpiresAt,
    );
    await expect(users.countActiveOnlineStudents([ids[1]])).resolves.toBe(1);

    await store.revoke(claims, '');
    await expect(store.recordPresence(claims, '')).resolves.toBe(false);
    await expect(users.countActiveOnlineStudents([ids[1]])).resolves.toBe(1);
    await sessions.updateMany(
      { userId, revokedAt: null },
      { idleExpiresAt: new Date(0) },
    );
    await expect(users.countActiveOnlineStudents([ids[1]])).resolves.toBe(0);
    const recent = await users.getActiveUsersForSessions(
      { status: 'recent', search: 'Account 1' },
      profileCollection,
    );
    expect(recent.items.map(({ _id }) => _id)).toEqual([ids[1]]);
  });

  it('counts only sessions for the current token version after account-wide revocation', async () => {
    const accountId = ids[2];
    const userId = String(accountId);
    const onlineCount = () => users.countActiveOnlineStudents([accountId]);
    await sessions.updateOne(
      { userId },
      { $set: { lastVisibleAt: new Date() } },
    );
    await expect(onlineCount()).resolves.toBe(1);

    await users.revokeAllSessions(userId);
    await expect(onlineCount()).resolves.toBe(0);

    const now = new Date();
    await sessions.create({
      _id: randomBytes(32).toString('hex'),
      userId,
      tokenVersion: 1,
      createdAt: now,
      lastVisibleAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
    });
    await expect(onlineCount()).resolves.toBe(1);
  });
});
