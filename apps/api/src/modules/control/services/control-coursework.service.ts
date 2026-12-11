import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  calculateGradeScale,
  CONTROL_COMPONENT_KEYS,
  PERMISSIONS,
} from '@student-portal/shared';
import { randomUUID } from 'node:crypto';
import { Model, Types, type ClientSession } from 'mongoose';
import type { AuthenticatedUser } from '../../auth/types/authenticated-request';
import { ControlReleaseStore } from '../../grades/control-release.store';
import { Grade, type GradeDocument } from '../../grades/schemas/grade.schema';
import { courseWithdrawalRequests } from '../../registrations/utils/control-withdrawal.util';
import type { StudentProfile } from '../../students/schemas/student-profile.schema';
import type { User } from '../../users/schemas/user.schema';
import type { ControlSheet } from '../schemas/control-sheet.schema';
import type { GradeAuditLog } from '../schemas/grade-audit-log.schema';
import {
  calculateAutomaticCoursework,
  courseworkFingerprint,
  scaleCourseworkBase,
} from '../utils/coursework-calculation.util';
import { ControlAccessService } from './control-access.service';
import { ControlSheetsService } from './control-sheets.service';
import { GradingSchemeService } from './grading-scheme.service';

type Scope = Pick<ControlSheet, 'courseId' | 'academicYear' | 'semester'>;
type Sheet = ControlSheet & { _id: Types.ObjectId };
type Calculation = Exclude<
  ReturnType<typeof calculateAutomaticCoursework>,
  { reason: string }
>;
type Mark = Pick<
  Grade,
  | 'studentId'
  | 'examType'
  | 'grade'
  | 'rev'
  | 'status'
  | 'isPublished'
  | 'cleared'
  | 'carriedFrom'
  | 'courseworkCalculation'
> & { _id: Types.ObjectId };

export interface CourseworkPreviewRow {
  studentId: Types.ObjectId;
  studentCode: string;
  name: string;
  nameAr?: string;
  previous: number | null;
  midterm?: { grade: number; status: string };
  final?: { grade: number; status: string };
  result:
    | 'change'
    | 'unchanged'
    | 'protected'
    | 'withdrawal'
    | 'ineligible'
    | 'unentered'
    | 'invalid_source'
    | 'ic_review'
    | 'special_state'
    | 'scheme';
  calculation?: Calculation;
  fingerprint?: string;
  targetRevision: number;
}

interface Run {
  _id: Types.ObjectId;
  sheetId: Types.ObjectId;
  state: 'preview' | 'queued' | 'applying' | 'applied' | 'stale' | 'failed';
  revision: number;
  schemeVersion: number;
  policyVersion: number;
  settingsVersion?: number;
  lowIc?: boolean;
  totalBatches: number;
  nextBatch: number;
  counts: Record<string, number>;
  applied: number;
  stale: number;
  attempts?: number;
  actorId: Types.ObjectId;
  createdAt: Date;
  expiresAt?: Date;
  lease?: string;
  leaseUntil?: Date;
  failure?: string;
}

interface Batch {
  runId: Types.ObjectId;
  index: number;
  rows: CourseworkPreviewRow[];
  staleIds?: string[];
  expiresAt?: Date;
}

type DisplayRow = CourseworkPreviewRow & { displayStatus: string };

export interface CourseworkSettings {
  enabled: boolean;
  lowIc: boolean;
  version: number;
}

const SETTINGS_ID = 'global';
const DEFAULT_SETTINGS: CourseworkSettings = {
  enabled: true,
  lowIc: false,
  version: 0,
};
const BATCH_SIZE = 250;
const PAGE_SIZE = 50;
const PREVIEW_LIFETIME = 30 * 60_000;
const COMPLETED_LIFETIME = 30 * 24 * 60 * 60_000;
const EDITABLE = ['DRAFT', 'RETURNED', 'IN_REVIEW'];
const finalInputs = ['midterm', 'final'] as const;

@Injectable()
export class ControlCourseworkService {
  private readonly logger = new Logger(ControlCourseworkService.name);
  private indexes?: Promise<unknown>;

  constructor(
    @InjectModel(Grade.name) private readonly grades: Model<GradeDocument>,
    private readonly sheets: ControlSheetsService,
    private readonly access: ControlAccessService,
    private readonly schemes: GradingSchemeService,
  ) {}

  private collection<T extends object>(model: string, fallback: string) {
    const connection = this.grades.db;
    return connection.db!.collection<T>(
      connection.models[model]?.collection.name ?? fallback,
    );
  }

  private get runs() {
    return this.collection<Run>('', 'control_coursework_runs');
  }

  private get batches() {
    return this.collection<Batch>('', 'control_coursework_batches');
  }

  private get settingsStore() {
    return this.collection<
      CourseworkSettings & {
        _id: string;
        updatedBy?: Types.ObjectId;
        updatedAt?: Date;
      }
    >('', 'control_coursework_settings');
  }

  private async globalSettings(
    session?: ClientSession,
  ): Promise<CourseworkSettings> {
    const settings = await this.settingsStore.findOne(
      { _id: SETTINGS_ID },
      { session },
    );
    if (!settings) return DEFAULT_SETTINGS;
    return {
      enabled: settings.enabled,
      lowIc: settings.lowIc,
      version: settings.version,
    };
  }

  async adminSettings(user: AuthenticatedUser) {
    if (user.role !== 'admin') throw new ForbiddenException();
    return this.globalSettings();
  }

  async configure(user: AuthenticatedUser, input: CourseworkSettings) {
    const current = await this.adminSettings(user);
    if (current.version !== input.version)
      throw new ConflictException('COURSEWORK_SETTINGS_CHANGED');
    if (current.enabled === input.enabled && current.lowIc === input.lowIc)
      return current;
    await this.settingsStore.updateOne(
      { _id: SETTINGS_ID },
      { $setOnInsert: DEFAULT_SETTINGS },
      { upsert: true },
    );
    const changed = await this.settingsStore.updateOne(
      { _id: SETTINGS_ID, version: input.version },
      {
        $set: {
          enabled: input.enabled,
          lowIc: input.lowIc,
          updatedBy: new Types.ObjectId(user._id),
          updatedAt: new Date(),
        },
        $inc: { version: 1 },
      },
    );
    if (!changed.matchedCount)
      throw new ConflictException('COURSEWORK_SETTINGS_CHANGED');
    return {
      enabled: input.enabled,
      lowIc: input.lowIc,
      version: input.version + 1,
    };
  }

  private get release() {
    return new ControlReleaseStore(this.grades.db);
  }

  private prepare() {
    return (this.indexes ??= Promise.all([
      this.runs.createIndex({ state: 1, leaseUntil: 1, createdAt: 1 }),
      this.runs.createIndex({ sheetId: 1, state: 1, createdAt: -1 }),
      this.runs.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      this.batches.createIndex({ runId: 1, index: 1 }, { unique: true }),
      this.batches.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]).catch((error: unknown) => {
      this.indexes = undefined;
      throw error;
    }));
  }

  private async scope(user: AuthenticatedUser, id: string) {
    this.access.assertPermission(user, PERMISSIONS.CONTROL_ACCESS);
    const result = await this.sheets.requireSheetInScope(user, id);
    if (result.sheet.component !== 'coursework')
      throw new NotFoundException('Coursework sheet required');
    return result;
  }

  private assertRead(user: AuthenticatedUser) {
    const caps = this.access.getCapabilities(user);
    if (!caps.canPreviewCoursework && !caps.canApplyCoursework)
      throw new ForbiddenException('Coursework automation permission required');
  }

  private assertEditable(sheet: Sheet, runId?: Types.ObjectId) {
    if (
      sheet.locked ||
      !EDITABLE.includes(sheet.workflowState ?? 'DRAFT') ||
      (sheet.courseworkRunId
        ? !sheet.courseworkRunId.equals(runId)
        : Boolean(runId))
    )
      throw new ConflictException('COURSEWORK_SHEET_NOT_EDITABLE');
  }

  private async assertUnpublished(scope: Scope, session?: ClientSession) {
    if (
      await this.collection('', 'control_release_pointers').findOne(
        {
          active: true,
          'scope.courseId': scope.courseId,
          'scope.academicYear': scope.academicYear,
          'scope.semester': scope.semester,
          'scope.component': { $in: ['coursework', 'final'] },
        },
        { session },
      )
    )
      throw new ConflictException('COURSEWORK_ALREADY_PUBLISHED');
  }

  async settings(user: AuthenticatedUser, id: string) {
    this.assertRead(user);
    const { sheet } = await this.scope(user, id);
    const [settings, policy, scheme] = await Promise.all([
      this.globalSettings(),
      this.release.policy(sheet),
      this.schemes.getScheme(
        String(sheet.courseId),
        sheet.academicYear,
        sheet.semester,
      ),
    ]);
    const disabledComponents = CONTROL_COMPONENT_KEYS.filter(
      (key) =>
        !scheme.components.some(
          (component) => component.key === key && component.enabled,
        ),
    );
    const coursework = scheme.components.find(
      ({ key }) => key === 'coursework',
    );
    const midterm = scheme.components.find(({ key }) => key === 'midterm');
    const preview =
      sheet.courseworkRunId || !settings.enabled
        ? null
        : await this.runs.findOne(
            {
              sheetId: sheet._id,
              state: 'preview',
              expiresAt: { $gt: new Date() },
              revision: sheet.revision ?? 0,
              policyVersion: policy.version,
              settingsVersion: settings.version,
              schemeVersion: scheme.version,
            },
            { sort: { createdAt: -1 }, projection: { _id: 1 } },
          );
    return {
      ...settings,
      eligible: disabledComponents.length === 0,
      disabledComponents,
      passPercentage: policy.rules.passPercentage,
      finalMinimumPercentage: policy.rules.finalMinimumPercentage,
      midtermReviewBelow: midterm ? midterm.max / 2 : undefined,
      lowIcRange: coursework && [
        scaleCourseworkBase(7, coursework),
        scaleCourseworkBase(8, coursework),
      ],
      activeRunId: sheet.courseworkRunId?.toString(),
      previewRunId: preview?._id.toString(),
    };
  }

  private async inputs(
    scope: Scope,
    ids: Types.ObjectId[],
    session?: ClientSession,
  ) {
    const marks = await this.collection<Mark>('Grade', 'grades')
      .find(
        {
          ...scope,
          studentId: { $in: ids },
          examType: { $in: ['coursework', ...finalInputs] },
        },
        {
          session,
          projection: {
            studentId: 1,
            examType: 1,
            grade: 1,
            rev: 1,
            status: 1,
            cleared: 1,
            isPublished: 1,
            carriedFrom: 1,
            courseworkCalculation: 1,
          },
        },
      )
      .toArray();
    const profiles = await this.collection<StudentProfile>(
      'StudentProfile',
      'student_profiles',
    )
      .find(
        {
          userId: { $in: ids },
          $or: [
            { isBlocked: true },
            { officialEnrollmentStatus: { $in: ['PROVISIONAL', 'CANCELLED'] } },
          ],
        },
        { session, projection: { userId: 1 } },
      )
      .toArray();
    const byStudent = new Map<string, Map<string, Mark>>();
    for (const mark of marks) {
      const studentId = String(mark.studentId);
      const entries = byStudent.get(studentId) ?? new Map<string, Mark>();
      entries.set(mark.examType, mark);
      byStudent.set(studentId, entries);
    }
    return {
      byStudent,
      excluded: new Set(profiles.map(({ userId }) => String(userId))),
    };
  }

  async preview(user: AuthenticatedUser, id: string) {
    this.access.assertPermission(user, PERMISSIONS.CONTROL_COURSEWORK_PREVIEW);
    const { sheet } = await this.scope(user, id);
    this.assertEditable(sheet);
    await this.assertUnpublished(sheet);
    await this.prepare();
    const scope = {
      courseId: sheet.courseId,
      academicYear: sheet.academicYear,
      semester: sheet.semester,
    };
    const [scheme, policy, roster, withdrawals, settings] = await Promise.all([
      this.schemes.getScheme(
        String(sheet.courseId),
        sheet.academicYear,
        sheet.semester,
      ),
      this.release.policy(sheet),
      this.sheets.getRosterStudentIds(
        sheet.courseCode,
        sheet.academicYear,
        sheet.semester,
      ),
      courseWithdrawalRequests(this.grades.db, sheet),
      this.globalSettings(),
    ]);
    if (!settings.enabled)
      throw new ConflictException('COURSEWORK_RULES_DISABLED');
    const rules = {
      ...policy.rules,
      courseworkAutomation: { lowIc: settings.lowIc },
    };
    const pending = new Set(
      withdrawals.map(({ studentId }) => String(studentId)),
    );
    const ids = [...roster]
      .sort()
      .map((studentId) => new Types.ObjectId(studentId));
    const run: Run = {
      _id: new Types.ObjectId(),
      sheetId: sheet._id,
      state: 'preview',
      revision: sheet.revision ?? 0,
      schemeVersion: scheme.version,
      policyVersion: policy.version,
      settingsVersion: settings.version,
      lowIc: settings.lowIc,
      totalBatches: 0,
      nextBatch: 0,
      counts: {},
      applied: 0,
      stale: 0,
      actorId: new Types.ObjectId(user._id),
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + PREVIEW_LIFETIME),
    };
    for (let offset = 0; offset < ids.length; offset += BATCH_SIZE) {
      const group = ids.slice(offset, offset + BATCH_SIZE);
      const [{ byStudent, excluded }, users] = await Promise.all([
        this.inputs(scope, group),
        this.collection<User>('User', 'users')
          .find(
            { _id: { $in: group }, role: 'student' },
            { projection: { studentCode: 1, name: 1, nameAr: 1 } },
          )
          .toArray(),
      ]);
      const rows = users
        .map((student): CourseworkPreviewRow => {
          const studentId = String(student._id);
          const entries = byStudent.get(studentId);
          const current = entries?.get('coursework');
          const m = entries?.get('midterm');
          const f = entries?.get('final');
          const midterm = m?.cleared ? undefined : m;
          const final = f?.cleared ? undefined : f;
          const row = {
            studentId: student._id,
            studentCode: student.studentCode ?? '',
            name: student.name,
            nameAr: student.nameAr,
            previous: current && !current.cleared ? current.grade : null,
            targetRevision: current?.rev ?? 0,
            midterm: midterm && {
              grade: midterm.grade,
              status: midterm.status,
            },
            final: final && { grade: final.grade, status: final.status },
          };
          if (pending.has(studentId)) return { ...row, result: 'withdrawal' };
          if (excluded.has(studentId)) return { ...row, result: 'ineligible' };
          if (
            current &&
            !current.cleared &&
            (current.isPublished ||
              current.carriedFrom ||
              !current.courseworkCalculation)
          )
            return { ...row, result: 'protected' };
          const seed = [
            scope.courseId,
            scope.academicYear,
            scope.semester,
            studentId,
          ].join(':');
          const calculation = calculateAutomaticCoursework(
            scheme.components,
            rules,
            seed,
            midterm,
            final,
          );
          if (calculation.reason !== undefined)
            return { ...row, result: calculation.reason };
          const fingerprint = courseworkFingerprint(
            scheme.components,
            rules,
            midterm,
            final,
          );
          const saved = !current?.cleared && current?.courseworkCalculation;
          const unchanged =
            saved &&
            current?.grade === calculation.score &&
            (saved.fingerprint === fingerprint ||
              (saved.lowIc !== settings.lowIc &&
                saved.fingerprint ===
                  courseworkFingerprint(
                    scheme.components,
                    saved.lowIc === undefined
                      ? policy.rules
                      : {
                          ...policy.rules,
                          courseworkAutomation: { lowIc: saved.lowIc },
                        },
                    midterm,
                    final,
                  )));
          return {
            ...row,
            calculation,
            fingerprint,
            result: unchanged ? 'unchanged' : 'change',
          };
        })
        .sort((a, b) => String(a.studentId).localeCompare(String(b.studentId)));
      for (const row of rows)
        run.counts[row.result] = (run.counts[row.result] ?? 0) + 1;
      await this.batches.insertOne({
        runId: run._id,
        index: run.totalBatches++,
        rows,
        expiresAt: run.expiresAt,
      });
    }
    await this.runs.insertOne(run);
    return this.status(user, id, String(run._id), 0);
  }

  async status(
    user: AuthenticatedUser,
    id: string,
    runId: string,
    page: number,
    filters: { search?: string; status?: string } = {},
  ) {
    this.assertRead(user);
    const { sheet } = await this.scope(user, id);
    const run = await this.runs.findOne({
      _id: new Types.ObjectId(runId),
      sheetId: sheet._id,
    });
    if (!run) throw new NotFoundException('Coursework calculation not found');
    const offset = page * PAGE_SIZE;
    const total = Object.values(run.counts).reduce(
      (sum, count) => sum + count,
      0,
    );
    const interrupted = run.state === 'stale' || run.state === 'failed';
    const search = filters.search
      ?.trim()
      .replace(/[٠-٩۰-۹]/g, (digit) =>
        String('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(digit) % 10),
      );
    const pattern = search?.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
    const source = [
      { $match: { runId: run._id } },
      { $sort: { index: 1 } },
      { $unwind: '$rows' },
    ];
    const displayStatus = {
      $set: {
        'rows.displayStatus': {
          $switch: {
            branches: [
              {
                case: {
                  $in: [
                    { $toString: '$rows.studentId' },
                    { $ifNull: ['$staleIds', []] },
                  ],
                },
                then: 'stale',
              },
              {
                case: {
                  $and: [
                    { $lt: ['$index', run.nextBatch] },
                    { $eq: ['$rows.result', 'change'] },
                  ],
                },
                then: 'saved',
              },
              {
                case: {
                  $and: [
                    { $literal: interrupted },
                    { $eq: ['$rows.result', 'change'] },
                  ],
                },
                then: 'stale',
              },
            ],
            default: '$rows.result',
          },
        },
      },
    };
    const paginate = [{ $skip: offset }, { $limit: PAGE_SIZE }];
    let rows: DisplayRow[];
    let filteredCount = total;
    if (pattern || filters.status) {
      const [selection] = await this.batches
        .aggregate<{
          rows: DisplayRow[];
          count: Array<{ total: number }>;
        }>([
          ...source,
          ...(pattern
            ? [
                {
                  $match: {
                    $or: ['name', 'nameAr', 'studentCode'].map((field) => ({
                      [`rows.${field}`]: { $regex: pattern, $options: 'i' },
                    })),
                  },
                },
              ]
            : []),
          ...(filters.status ? [displayStatus] : []),
          ...(filters.status
            ? [{ $match: { 'rows.displayStatus': filters.status } }]
            : []),
          {
            $facet: {
              rows: [
                ...paginate,
                ...(filters.status ? [] : [displayStatus]),
                { $replaceWith: '$rows' },
              ],
              count: [{ $count: 'total' }],
            },
          },
        ])
        .toArray();
      rows = selection?.rows ?? [];
      filteredCount = selection?.count[0]?.total ?? 0;
    } else {
      rows = await this.batches
        .aggregate<DisplayRow>([
          ...source,
          ...paginate,
          displayStatus,
          { $replaceWith: '$rows' },
        ])
        .toArray();
    }
    return {
      runId,
      state: run.state,
      counts: run.counts,
      applied: run.applied,
      stale: interrupted ? (run.counts.change ?? 0) - run.applied : run.stale,
      settingsVersion: run.settingsVersion,
      page,
      pages: Math.ceil(filteredCount / PAGE_SIZE),
      total,
      filteredCount,
      totalBatches: run.totalBatches,
      processedBatches: run.nextBatch,
      rows,
      staleIds: rows
        .filter(({ displayStatus }) => displayStatus === 'stale')
        .map(({ studentId }) => String(studentId)),
      failure: run.failure,
    };
  }

  async enqueue(user: AuthenticatedUser, id: string, runId: string) {
    this.access.assertPermission(user, PERMISSIONS.CONTROL_COURSEWORK_APPLY);
    const { sheet } = await this.scope(user, id);
    await this.access.assertCourseGradeWrite(user, sheet.courseId, sheet);
    const session = await this.grades.db.startSession();
    try {
      await session.withTransaction(async () => {
        const run = await this.runs.findOne(
          { _id: new Types.ObjectId(runId), sheetId: sheet._id },
          { session },
        );
        if (!run)
          throw new NotFoundException('Coursework calculation not found');
        if (run.state !== 'preview') return;
        const target = await this.collection<Sheet>(
          'ControlSheet',
          'control_sheets',
        ).findOne({ _id: sheet._id }, { session });
        if (!target) throw new NotFoundException('Coursework sheet not found');
        this.assertEditable(target);
        await this.assertUnpublished(sheet, session);
        if (
          run.expiresAt! <= new Date() ||
          run.revision !== (target.revision ?? 0)
        )
          throw new ConflictException('COURSEWORK_PREVIEW_STALE');
        const policy = await this.release.policy(sheet, session);
        const settings = await this.globalSettings(session);
        if (!settings.enabled)
          throw new ConflictException('COURSEWORK_RULES_DISABLED');
        const scheme = await this.schemes.getScheme(
          String(sheet.courseId),
          sheet.academicYear,
          sheet.semester,
          session,
        );
        if (
          policy.version !== run.policyVersion ||
          scheme.version !== run.schemeVersion ||
          settings.version !== run.settingsVersion
        )
          throw new ConflictException('COURSEWORK_PREVIEW_STALE');
        const state = run.counts.change ? 'queued' : 'applied';
        if (state === 'queued') {
          await this.collection<Sheet>(
            'ControlSheet',
            'control_sheets',
          ).updateOne(
            { _id: sheet._id },
            { $set: { courseworkRunId: run._id }, $inc: { revision: 1 } },
            { session },
          );
          await this.batches.updateMany(
            { runId: run._id },
            { $unset: { expiresAt: '' } },
            { session },
          );
        }
        await this.runs.updateOne(
          { _id: run._id },
          {
            $set: { state, actorId: new Types.ObjectId(user._id) },
            ...(state === 'queued' ? { $unset: { expiresAt: '' } } : {}),
          },
          { session },
        );
      });
    } finally {
      await session.endSession();
    }
    return this.status(user, id, runId, 0);
  }

  async processQueued() {
    await this.prepare();
    const lease = randomUUID();
    const now = new Date();
    const run = await this.runs.findOneAndUpdate(
      {
        $or: [
          { state: 'queued' },
          { state: 'applying', leaseUntil: { $lte: now } },
        ],
      },
      {
        $set: {
          state: 'applying',
          lease,
          leaseUntil: new Date(Date.now() + 60_000),
        },
        $inc: { attempts: 1 },
      },
      { sort: { createdAt: 1 }, returnDocument: 'after' },
    );
    if (!run) return;
    const current = await this.collection<User>('User', 'users').findOne(
      { _id: run.actorId, isActive: { $ne: false } },
      {
        projection: {
          name: 1,
          role: 1,
          permissions: 1,
          staffType: 1,
          tokenVersion: 1,
          mustChangePassword: 1,
        },
      },
    );
    try {
      if (!current || current.mustChangePassword)
        throw new ForbiddenException('COURSEWORK_OPERATOR_ACCESS_CHANGED');
      const actor = {
        ...current,
        _id: String(current._id),
        permissions: current.permissions ?? [],
      } as AuthenticatedUser;
      this.access.assertPermission(actor, PERMISSIONS.CONTROL_COURSEWORK_APPLY);
      const { sheet, course } = await this.scope(actor, String(run.sheetId));
      await this.access.assertCourseGradeWrite(actor, sheet.courseId, sheet);
      for (let count = 0; count < 8; count++) {
        if (await this.processBatch(run._id, lease, sheet, course)) return;
      }
      await this.runs.updateOne(
        { _id: run._id, lease },
        { $set: { state: 'queued' }, $unset: { lease: '', leaseUntil: '' } },
      );
    } catch (error) {
      const stale =
        error instanceof ConflictException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException;
      const failed =
        !stale &&
        ((
          await this.runs.findOne(
            { _id: run._id, lease },
            { projection: { attempts: 1 } },
          )
        )?.attempts ?? 0) >= 3;
      if (stale || failed) {
        const session = await this.grades.db.startSession();
        try {
          await session.withTransaction(() =>
            this.finish(
              run._id,
              run.sheetId,
              lease,
              stale ? 'stale' : 'failed',
              session,
              stale && error instanceof Error
                ? error.message
                : 'COURSEWORK_WRITE_FAILED',
            ),
          );
        } finally {
          await session.endSession();
        }
      } else {
        this.logger.warn(
          `Coursework calculation will retry: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private async finish(
    runId: Types.ObjectId,
    sheetId: Types.ObjectId,
    lease: string,
    state: 'applied' | 'stale' | 'failed',
    session: ClientSession,
    failure?: string,
  ) {
    const expiresAt = new Date(Date.now() + COMPLETED_LIFETIME);
    const done = await this.runs.updateOne(
      { _id: runId, lease },
      {
        $set: { state, expiresAt, ...(failure ? { failure } : {}) },
        $unset: { lease: '', leaseUntil: '' },
      },
      { session },
    );
    if (!done.matchedCount) return;
    await this.collection<Sheet>('ControlSheet', 'control_sheets').updateOne(
      { _id: sheetId, courseworkRunId: runId },
      { $unset: { courseworkRunId: '' }, $inc: { revision: 1 } },
      { session },
    );
    await this.batches.updateMany(
      { runId },
      { $set: { expiresAt } },
      { session },
    );
  }

  private async processBatch(
    runId: Types.ObjectId,
    lease: string,
    sheet: Sheet,
    course: { code: string; name: string; nameAr?: string; nameEn?: string },
  ) {
    const session = await this.grades.db.startSession();
    try {
      return await session.withTransaction(async () => {
        const run = await this.runs.findOne({ _id: runId, lease }, { session });
        if (!run) return true;
        const batch = await this.batches.findOne(
          { runId, index: run.nextBatch },
          { session },
        );
        if (!batch) {
          await this.finish(
            runId,
            sheet._id,
            lease,
            run.nextBatch === run.totalBatches ? 'applied' : 'failed',
            session,
          );
          return true;
        }
        const candidateRows = batch.rows.filter(
          ({ result }) => result === 'change',
        );
        if (!candidateRows.length)
          return this.advance(run, lease, 0, 0, session);
        const scope = {
          courseId: sheet.courseId,
          academicYear: sheet.academicYear,
          semester: sheet.semester,
        };
        const sheetCollection = this.collection<Sheet>(
          'ControlSheet',
          'control_sheets',
        );
        const target = await sheetCollection.findOne(
          { _id: sheet._id },
          { session },
        );
        if (!target) throw new NotFoundException('Coursework sheet not found');
        this.assertEditable(target, runId);
        await this.assertUnpublished(scope, session);
        const scheme = await this.schemes.getScheme(
          String(sheet.courseId),
          sheet.academicYear,
          sheet.semester,
          session,
        );
        const policy = await this.release.policy(scope, session);
        // Queued runs keep the approved rule even if the global setting changes.
        const calculationPolicy =
          run.lowIc === undefined
            ? policy.rules
            : { ...policy.rules, courseworkAutomation: { lowIc: run.lowIc } };
        if (
          policy.version !== run.policyVersion ||
          scheme.version !== run.schemeVersion
        )
          throw new ConflictException('COURSEWORK_PREVIEW_STALE');
        const ids = candidateRows.map(({ studentId }) => studentId);
        const { byStudent, excluded } = await this.inputs(scope, ids, session);
        const roster = await this.sheets.getRosterStudentIds(
          course.code,
          sheet.academicYear,
          sheet.semester,
          ids,
          session,
        );
        const pending = new Set(
          (
            await courseWithdrawalRequests(this.grades.db, sheet, session, ids)
          ).map(({ studentId }) => String(studentId)),
        );
        const rules = scheme.components.find(
          ({ key }) => key === 'coursework',
        )!;
        const staleIds: string[] = [];
        const writes = candidateRows.flatMap((row) => {
          const studentId = String(row.studentId);
          const entries = byStudent.get(studentId);
          const previous = entries?.get('coursework');
          const m = entries?.get('midterm');
          const f = entries?.get('final');
          if (
            !roster.has(studentId) ||
            excluded.has(studentId) ||
            pending.has(studentId) ||
            (previous?.rev ?? 0) !== row.targetRevision ||
            (previous &&
              !previous.cleared &&
              (previous.isPublished ||
                previous.carriedFrom ||
                !previous.courseworkCalculation)) ||
            row.fingerprint !==
              courseworkFingerprint(
                scheme.components,
                calculationPolicy,
                m?.cleared ? undefined : m,
                f?.cleared ? undefined : f,
              )
          ) {
            staleIds.push(studentId);
            return [];
          }
          const calculation = row.calculation!;
          const percentage =
            Math.round((calculation.score / rules.max) * 10000) / 100;
          const scale = calculateGradeScale(percentage);
          const gradeId = previous?._id ?? new Types.ObjectId();
          return [
            {
              gradeId,
              previous,
              row,
              change: {
                ...scope,
                examType: 'coursework' as const,
                studentId: row.studentId,
                studentCode: row.studentCode,
                courseCode: course.code,
                courseName: course.name,
                courseNameAr: course.nameAr,
                courseNameEn: course.nameEn,
                grade: calculation.score,
                maxGrade: rules.max,
                percentage,
                letterGrade: scale.letter,
                gradePoints: scale.points,
                status: 'present' as const,
                isPublished: false,
                cleared: false,
                controlManaged: true,
                updatedBy: run.actorId,
                courseworkCalculation: {
                  runId: String(runId),
                  fingerprint: row.fingerprint,
                  ...(run.lowIc === undefined ? {} : { lowIc: run.lowIc }),
                  base: calculation.base,
                  passingBoost: calculation.passingBoost,
                  upgrade: calculation.upgrade,
                },
              },
            },
          ];
        });
        if (writes.length) {
          // The source sheet write fences concurrent entry, review and grace updates.
          await sheetCollection.updateMany(
            { ...scope, component: { $in: [...finalInputs] } },
            { $inc: { courseworkSourceFence: 1 } },
            { session },
          );
          await sheetCollection.updateOne(
            { _id: sheet._id },
            { $inc: { revision: 1 } },
            { session },
          );
          await this.grades.bulkWrite(
            writes.map(({ gradeId, previous, change }) => ({
              updateOne: {
                filter: { _id: gradeId },
                update: {
                  $set: change,
                  $inc: { rev: 1 },
                  ...(previous
                    ? {
                        $unset: {
                          controlApprovedRev: '',
                          attendanceMark: '',
                          quizzesMark: '',
                        },
                      }
                    : {}),
                },
                upsert: !previous,
              },
            })),
            { session, ordered: true },
          );
          await this.collection<GradeAuditLog>(
            'GradeAuditLog',
            'grade_audit_logs',
          ).insertMany(
            writes.map(({ gradeId, previous, row, change }) => ({
              ...scope,
              sheetId: sheet._id,
              gradeId,
              studentId: row.studentId,
              component: 'coursework',
              actorId: run.actorId,
              source: 'SYSTEM',
              action: previous ? 'UPDATE' : 'CREATE',
              reason: 'Automatic coursework',
              oldValue: previous
                ? {
                    score: previous.grade,
                    status: previous.status,
                    rev: previous.rev,
                  }
                : null,
              newValue: {
                score: change.grade,
                status: change.status,
                ...change.courseworkCalculation,
              },
              opId: `coursework:${runId.toHexString()}:${row.studentId.toHexString()}`,
              at: new Date(),
            })),
            { session },
          );
          await this.schemes.freeze(
            String(scope.courseId),
            scope.academicYear,
            scope.semester,
            session,
          );
        }
        if (staleIds.length)
          await this.batches.updateOne(
            { runId, index: batch.index },
            { $set: { staleIds } },
            { session },
          );
        return this.advance(
          run,
          lease,
          writes.length,
          staleIds.length,
          session,
        );
      });
    } finally {
      await session.endSession();
    }
  }

  private async advance(
    run: Run,
    lease: string,
    applied: number,
    stale: number,
    session: ClientSession,
  ) {
    const advanced = await this.runs.updateOne(
      { _id: run._id, lease },
      {
        $inc: { nextBatch: 1, applied, stale },
        $set: { leaseUntil: new Date(Date.now() + 60_000), attempts: 0 },
      },
      { session },
    );
    if (!advanced.matchedCount)
      throw new ConflictException('COURSEWORK_LEASE_CHANGED');
    if (run.nextBatch + 1 < run.totalBatches) return false;
    await this.finish(run._id, run.sheetId, lease, 'applied', session);
    return true;
  }
}
