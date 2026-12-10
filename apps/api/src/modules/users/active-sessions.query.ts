import { BadRequestException } from '@nestjs/common';
import { Types, type PipelineStage } from 'mongoose';
import { normalizeSearchTerm } from '../../common/utils/search.util';
import { PRESENCE_WINDOW_MS } from '../auth/services/auth-session-store.service';

export interface ActiveSessionsQuery {
  windowMinutes?: string;
  limit?: string;
  search?: string;
  role?: string;
  status?: string;
  cursor?: string;
  summaryOnly?: string;
}

export interface PresenceSummary {
  totalActive: number;
  onlineNow: number;
  onlineStudents: number;
  totalStudents: number;
  onlineStaff: number;
  totalStaff: number;
}

const fields = {
  _id: 1,
  name: 1,
  role: 1,
  staffType: 1,
  studentCode: 1,
  email: 1,
  lastLoginAt: 1,
  sessionStartedAt: 1,
  lastActiveAt: 1,
  lastAction: 1,
  lastActionAr: 1,
  lastActionRoute: 1,
  sessionDevice: 1,
  isOnline: 1,
  sortAt: 1,
} as const;

function activeAccount(
  now: Date,
  roles: string[],
  studentIds?: Types.ObjectId[],
) {
  return {
    role: { $in: roles },
    isActive: true,
    admissionArchivedAt: null,
    ...(studentIds ? { _id: { $in: studentIds } } : {}),
    $and: [
      { $or: [{ lockUntil: null }, { lockUntil: { $lte: now } }] },
      { $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }] },
    ],
  };
}

function visibleUsers(
  now: Date,
  userCollection: string,
  roles: string[],
  studentIds?: Types.ObjectId[],
): PipelineStage.UnionWith['$unionWith'] {
  return {
    coll: 'auth_sessions',
    pipeline: [
      {
        $match: {
          lastVisibleAt: { $gt: new Date(now.getTime() - PRESENCE_WINDOW_MS) },
          revokedAt: null,
          expiresAt: { $gt: now },
          $or: [{ idleExpiresAt: null }, { idleExpiresAt: { $gt: now } }],
        },
      },
      { $group: { _id: { user: '$userId', version: '$tokenVersion' } } },
      {
        $set: {
          userId: {
            $convert: {
              input: '$_id.user',
              to: 'objectId',
              onError: null,
              onNull: null,
            },
          },
        },
      },
      {
        $lookup: {
          from: userCollection,
          localField: 'userId',
          foreignField: '_id',
          let: { version: '$_id.version' },
          pipeline: [
            {
              $match: {
                ...activeAccount(now, roles, studentIds),
                $expr: {
                  $eq: [{ $ifNull: ['$tokenVersion', 0] }, '$$version'],
                },
              },
            },
            { $project: fields },
          ],
          as: 'account',
        },
      },
      { $unwind: '$account' },
      { $replaceWith: '$account' },
      { $set: { isOnline: true } },
    ],
  };
}

export function visibleUserCountQuery(
  userCollection: string,
  roles: string[],
  studentIds?: Types.ObjectId[],
): PipelineStage[] {
  return [
    { $match: { _id: null } },
    { $unionWith: visibleUsers(new Date(), userCollection, roles, studentIds) },
    { $count: 'total' },
  ];
}

function numberParam(value: string | undefined, fallback: number, max: number) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw new BadRequestException(`Expected an integer between 1 and ${max}`);
  }
  return n;
}

function cursorCondition(cursor: string) {
  if (typeof cursor !== 'string' || !/^[\w-]{1,80}$/.test(cursor)) {
    throw new BadRequestException('Invalid sessions cursor');
  }
  const [time, id, extra] = Buffer.from(cursor, 'base64url')
    .toString('utf8')
    .split(',');
  const sortAt = new Date(Number(time));
  if (
    !time ||
    !id ||
    extra !== undefined ||
    !/^[a-f\d]{24}$/.test(id) ||
    !Number.isFinite(sortAt.getTime())
  ) {
    throw new BadRequestException('Invalid sessions cursor');
  }
  return {
    $or: [
      { sortAt: { $lt: sortAt } },
      { sortAt, _id: { $lt: new Types.ObjectId(id) } },
    ],
  };
}

export function buildActiveSessionsQuery(
  query: ActiveSessionsQuery,
  userCollection: string,
  profileCollection: string,
  now = new Date(),
) {
  const windowMinutes = numberParam(query.windowMinutes, 60, 1_440);
  const limit = numberParam(query.limit, 50, 100);
  const threshold = new Date(now.getTime() - windowMinutes * 60_000);
  const roles = ['student', 'staff', 'admin'];
  const items: PipelineStage.FacetPipelineStage[] = [];

  if (query.role === 'students') items.push({ $match: { role: 'student' } });
  else if (query.role === 'staff')
    items.push({ $match: { role: { $in: ['admin', 'staff'] } } });
  else if (query.role && query.role !== 'all')
    throw new BadRequestException('Invalid role filter');

  if (query.status === 'online') items.push({ $match: { isOnline: true } });
  else if (query.status === 'recent')
    items.push({ $match: { isOnline: false } });
  else if (query.status && query.status !== 'all')
    throw new BadRequestException('Invalid status filter');

  if (query.search !== undefined && typeof query.search !== 'string') {
    throw new BadRequestException('Invalid search');
  }
  const search = normalizeSearchTerm(query.search ?? '');
  if (search) {
    items.push(
      {
        $lookup: {
          from: profileCollection,
          localField: 'studentCode',
          foreignField: 'studentCode',
          pipeline: [
            { $match: { studentCode: { $type: 'string' } } },
            {
              $project: {
                fullName: 1,
                fullNameAr: 1,
                fullNameEn: 1,
                academicEmail: 1,
                department: 1,
              },
            },
          ],
          as: 'profile',
        },
      },
      {
        $match: {
          $or: [
            ...[
              'name',
              'studentCode',
              'email',
              'role',
              'staffType',
              'profile.fullName',
              'profile.fullNameAr',
              'profile.fullNameEn',
              'profile.academicEmail',
              'profile.department',
            ].map((field) => ({ [field]: { $regex: search, $options: 'i' } })),
            ...[
              { label: 'طالب student', match: { role: 'student' } },
              { label: 'مدير النظام system admin', match: { role: 'admin' } },
              {
                label: 'عضو هيئة تدريس دكتور faculty doctor',
                match: { role: 'staff', staffType: 'doctor' },
              },
              {
                label: 'مدرس مساعد assistant lecturer',
                match: { role: 'staff', staffType: 'assistant_lecturer' },
              },
              {
                label: 'معيد teaching assistant',
                match: { role: 'staff', staffType: 'teaching_assistant' },
              },
              {
                label: 'كادر إداري administrative staff',
                match: {
                  role: 'staff',
                  staffType: {
                    $nin: [
                      'doctor',
                      'assistant_lecturer',
                      'teaching_assistant',
                    ],
                  },
                },
              },
            ]
              .filter(({ label }) => new RegExp(search, 'i').test(label))
              .map(({ match }) => match),
          ],
        },
      },
    );
  }

  if (query.cursor) items.push({ $match: cursorCondition(query.cursor) });
  items.push({ $sort: { sortAt: -1, _id: -1 } }, { $limit: limit + 1 });

  const student = { $eq: ['$role', 'student'] };
  const staff = { $ne: ['$role', 'student'] };
  const countIf = (condition: unknown) => ({
    $sum: { $cond: [condition, 1, 0] },
  });
  const pipeline: PipelineStage[] = [
    {
      $match: {
        ...activeAccount(now, roles),
        lastActiveAt: { $gte: threshold },
        $expr: {
          $gt: ['$lastActiveAt', { $ifNull: ['$lastLogoutAt', new Date(0)] }],
        },
      },
    },
    { $project: fields },
    { $set: { isOnline: false } },
    { $unionWith: visibleUsers(now, userCollection, roles) },
    {
      $group: {
        _id: '$_id',
        account: { $first: '$$ROOT' },
        online: { $max: '$isOnline' },
      },
    },
    { $replaceWith: { $mergeObjects: ['$account', { isOnline: '$online' }] } },
    {
      $set: {
        sortAt: { $ifNull: ['$lastActiveAt', '$lastLoginAt', new Date(0)] },
      },
    },
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              totalActive: { $sum: 1 },
              onlineNow: countIf('$isOnline'),
              totalStudents: countIf(student),
              totalStaff: countIf(staff),
              onlineStudents: countIf({ $and: ['$isOnline', student] }),
              onlineStaff: countIf({ $and: ['$isOnline', staff] }),
            },
          },
          { $project: { _id: 0 } },
        ],
        ...(query.summaryOnly === 'true' ? {} : { items }),
      },
    },
  ];
  return { pipeline, limit, windowMinutes };
}

export function activeSessionsCursor(user: {
  sortAt: Date;
  _id: Types.ObjectId;
}) {
  return Buffer.from(`${user.sortAt.getTime()},${String(user._id)}`).toString(
    'base64url',
  );
}
