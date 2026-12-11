import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  OFFICIAL_POINTS_SCALE_VERSION,
  type ExamType,
  type Semester,
} from '@student-portal/shared';
import { createHash, randomUUID } from 'node:crypto';
import { Types, type ClientSession, type Model } from 'mongoose';
import { regradeSavedOfficialResult } from '../control/utils/official-result.util';
import { GradesService } from './grades.service';
import { Grade, type GradeDocument } from './schemas/grade.schema';
import { publishedLegacyOutcomes } from './utils/published-legacy-outcomes.util';

type Scope = { academicYear: string; semester: Semester };
type HistoricalMark = Grade & {
  _id: Types.ObjectId;
  rev?: number;
  updatedAt?: Date;
};
type TaskInput = {
  kind: 'control' | 'historical';
  sourceId: Types.ObjectId;
  studentIds: Types.ObjectId[];
  historical?: {
    fingerprint: string;
    studentId: Types.ObjectId;
    courseId: Types.ObjectId;
    previousLetter?: string;
    previousPoints?: number;
    nextLetter: string;
    nextPoints: number;
  };
};
type Job = {
  _id: string;
  scope: Scope;
  scaleVersion?: number;
  totalTasks: number;
  actorId: Types.ObjectId;
  createdAt: Date;
  leaseToken?: string;
  leaseExpiresAt?: Date;
};
type Task = TaskInput & {
  _id: string;
  jobId: string;
  index: number;
  state: 'pending' | 'applied' | 'done' | 'stale';
  progress: number;
};

const reconciliationLeaseId = new Types.ObjectId('0000000000000000000000c1');

const historicalFilter = {
  historicalImport: true,
  controlManaged: { $ne: true },
  isPublished: true,
  cleared: { $ne: true },
  examType: { $in: ['coursework', 'midterm', 'final'] satisfies ExamType[] },
};

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function markFingerprint(marks: HistoricalMark[]) {
  return digest(
    marks.map((mark) => [
      mark._id,
      mark.examType,
      mark.grade,
      mark.maxGrade,
      mark.status,
      mark.rev,
      mark.updatedAt,
      mark.officialPointsScaleVersion,
    ]),
  );
}

@Injectable()
export class OfficialScaleRegradeService {
  constructor(
    @InjectModel(Grade.name) private readonly grades: Model<GradeDocument>,
    private readonly academics: GradesService,
  ) {}

  private get jobs() {
    return this.grades.db.db!.collection<Job>('official_scale_regrade_jobs');
  }

  private get tasks() {
    return this.grades.db.db!.collection<Task>('official_scale_regrade_tasks');
  }

  private historicalMarks(
    scope: Scope,
    session?: ClientSession,
    attempt?: Pick<HistoricalMark, 'studentId' | 'courseId'>,
  ) {
    return this.grades.db
      .db!.collection<HistoricalMark>(this.grades.collection.name)
      .find({ ...historicalFilter, ...scope, ...attempt }, { session })
      .sort({ _id: 1 });
  }

  private async plan(scope: Scope, page: number) {
    const [releases, historical] = await Promise.all([
      this.academics.controlReleases.pointsScaleSources(
        scope.academicYear,
        scope.semester,
      ),
      this.historicalMarks(scope).toArray(),
    ]);
    const tasks: TaskInput[] = [];
    const issues: Array<{
      source: 'control' | 'historical';
      course: string;
      student: string;
      reason: 'unverified_total' | 'control_scope';
    }> = [];
    let controlChanges = 0;
    let historicalChanges = 0;
    for (const release of releases) {
      const code =
        release.marks[0]?.courseCode ?? String(release.scope.courseId);
      const codes = new Map(
        release.marks.map((mark) => [String(mark.studentId), mark.studentCode]),
      );
      const studentIds = release.results.flatMap(({ studentId, result }) => {
        const next = regradeSavedOfficialResult(result);
        if (!next) {
          if (result.official && result.passed)
            issues.push({
              source: 'control',
              course: code,
              student: codes.get(String(studentId)) ?? String(studentId),
              reason: 'unverified_total',
            });
          return [];
        }
        return next.letterGrade !== result.letterGrade ||
          next.gradePoints !== result.gradePoints
          ? [studentId]
          : [];
      });
      if (studentIds.length) {
        controlChanges += studentIds.length;
        tasks.push({ kind: 'control', sourceId: release._id, studentIds });
      }
    }
    const attempts = new Map<string, HistoricalMark[]>();
    for (const mark of historical) {
      const key = `${mark.studentId.toHexString()}:${mark.courseId.toHexString()}`;
      const attempt = attempts.get(key) ?? [];
      attempt.push(mark);
      attempts.set(key, attempt);
    }
    const controlCourses = new Set(
      releases.map(({ scope: releaseScope }) => String(releaseScope.courseId)),
    );
    for (const marks of attempts.values()) {
      const [entry] = marks;
      if (controlCourses.has(String(entry.courseId))) {
        issues.push({
          source: 'historical',
          course: entry.courseCode,
          student: entry.studentCode,
          reason: 'control_scope',
        });
        continue;
      }
      const [outcome] = publishedLegacyOutcomes(marks);
      const result = outcome?.officialResult;
      if (result && !result.passed) continue;
      if (
        !result &&
        marks.some((mark) =>
          [
            'absent',
            'banned',
            'excused',
            'incomplete',
            'withheld',
            'withdrawn',
          ].includes(mark.status),
        )
      )
        continue;
      const next = result && regradeSavedOfficialResult(result);
      if (
        !result ||
        !next ||
        !outcome ||
        !next.letterGrade ||
        next.gradePoints === null
      ) {
        issues.push({
          source: 'historical',
          course: entry.courseCode,
          student: entry.studentCode,
          reason: 'unverified_total',
        });
        continue;
      }
      if (
        next.letterGrade === result.letterGrade &&
        next.gradePoints === result.gradePoints
      )
        continue;
      historicalChanges++;
      tasks.push({
        kind: 'historical',
        sourceId: outcome._id,
        studentIds: [outcome.studentId],
        historical: {
          fingerprint: markFingerprint(marks),
          studentId: outcome.studentId,
          courseId: outcome.courseId,
          previousLetter: result.letterGrade ?? undefined,
          previousPoints: result.gradePoints ?? undefined,
          nextLetter: next.letterGrade,
          nextPoints: next.gradePoints,
        },
      });
    }
    const students = new Set(
      tasks.flatMap(({ studentIds }) => studentIds.map(String)),
    );
    return {
      tasks,
      summary: {
        digest: digest({
          scope,
          version: OFFICIAL_POINTS_SCALE_VERSION,
          releases: releases.map(({ _id }) => _id),
          historical: markFingerprint(historical),
          tasks,
        }),
        controlChanges,
        historicalChanges,
        affectedStudents: students.size,
        issueCount: issues.length,
        issues: issues.slice((page - 1) * 25, page * 25),
      },
    };
  }

  async preview(scope: Scope, page: number) {
    return (await this.plan(scope, page)).summary;
  }

  async start(scope: Scope, expectedDigest: string, actor: string) {
    const existing = await this.jobs.findOne({
      _id: expectedDigest,
      ...this.scopeFilter(scope),
    });
    if (existing) return this.status(existing._id);
    const { summary, tasks } = await this.plan(scope, 1);
    if (summary.digest !== expectedDigest)
      throw new ConflictException('SCALE_PREVIEW_STALE');
    await this.tasks.createIndex({ jobId: 1, state: 1, index: 1 });
    const session = await this.grades.db.startSession();
    try {
      await session.withTransaction(async () => {
        await this.jobs.insertOne(
          {
            _id: expectedDigest,
            scope,
            scaleVersion: OFFICIAL_POINTS_SCALE_VERSION,
            totalTasks: tasks.length,
            actorId: new Types.ObjectId(actor),
            createdAt: new Date(),
          },
          { session },
        );
        if (tasks.length)
          await this.tasks.insertMany(
            tasks.map((task, index) => ({
              ...task,
              index,
              jobId: expectedDigest,
              _id: `${expectedDigest}:${index}`,
              state: 'pending',
              progress: 0,
            })),
            { session },
          );
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    } finally {
      await session.endSession();
    }
    return this.status(expectedDigest);
  }

  private scopeFilter(scope: Scope) {
    return {
      'scope.academicYear': scope.academicYear,
      'scope.semester': scope.semester,
    };
  }

  async latest(scope: Scope) {
    const job = await this.jobs.findOne(this.scopeFilter(scope), {
      sort: { createdAt: -1 },
    });
    return job ? this.status(job._id) : null;
  }

  async status(jobId: string) {
    const job = await this.jobs.findOne({ _id: jobId });
    if (!job) throw new NotFoundException('Regrade job not found');
    const done = await this.tasks.countDocuments({ jobId, state: 'done' });
    const stale = await this.tasks.countDocuments({ jobId, state: 'stale' });
    return {
      id: jobId,
      done,
      stale,
      total: job.totalTasks,
      complete: done + stale >= job.totalTasks,
    };
  }

  async process(jobId: string) {
    const leaseToken = randomUUID();
    const job = await this.jobs.findOneAndUpdate(
      {
        _id: jobId,
        $or: [
          { leaseExpiresAt: { $exists: false } },
          { leaseExpiresAt: { $lte: new Date() } },
        ],
      },
      { $set: { leaseToken, leaseExpiresAt: new Date(Date.now() + 120_000) } },
      { returnDocument: 'after' },
    );
    if (!job) {
      const status = await this.status(jobId);
      if (status.complete) return status;
      throw new ConflictException('SCALE_JOB_BUSY');
    }
    try {
      if (job.scaleVersion !== OFFICIAL_POINTS_SCALE_VERSION)
        await this.tasks.updateMany(
          { jobId, state: 'pending' },
          { $set: { state: 'stale' } },
        );
      const pending = await this.tasks
        .find({
          jobId,
          state: { $in: ['applied', 'pending'] },
        })
        .sort({ index: 1 })
        .limit(25)
        .toArray();
      const first = pending[0];
      const selected = first?.kind === 'control' ? [first] : pending;
      for (const task of selected) {
        if (task.state === 'pending') await this.applyTask(job, task);
      }
      const applied = await this.tasks
        .find({
          _id: { $in: selected.map(({ _id }) => _id) },
          state: 'applied',
        })
        .toArray();
      const batches = applied.map((task) => ({
        task,
        ids: task.studentIds.slice(task.progress, task.progress + 25),
      }));
      const studentIds = batches.flatMap(({ ids }) => ids);
      if (studentIds.length) {
        await this.reconcileGpa(studentIds, leaseToken);
        await this.tasks.bulkWrite(
          batches.map(({ task, ids }) => {
            const progress = task.progress + ids.length;
            return {
              updateOne: {
                filter: {
                  _id: task._id,
                  state: 'applied',
                  progress: task.progress,
                },
                update: {
                  $set: {
                    progress,
                    state:
                      progress >= task.studentIds.length ? 'done' : 'applied',
                  },
                },
              },
            };
          }),
        );
      }
    } finally {
      await this.jobs.updateOne(
        { _id: jobId, leaseToken },
        { $unset: { leaseToken: '', leaseExpiresAt: '' } },
      );
    }
    return this.status(jobId);
  }

  private async reconcileGpa(studentIds: Types.ObjectId[], token: string) {
    const leases = this.grades.db.collection('control_reconciliation_leases');
    try {
      await leases.findOneAndUpdate(
        {
          _id: reconciliationLeaseId,
          $or: [
            { expiresAt: { $lt: new Date() } },
            { expiresAt: { $exists: false } },
          ],
        },
        { $set: { token, expiresAt: new Date(Date.now() + 120_000) } },
        { upsert: true, returnDocument: 'after' },
      );
    } catch (error) {
      if ((error as { code?: number }).code === 11000)
        throw new ConflictException('SCALE_JOB_BUSY');
      throw error;
    }
    try {
      await this.academics.syncPublishedAcademicProgress(studentIds, {
        promoteLevels: false,
      });
    } finally {
      await leases.deleteOne({ _id: reconciliationLeaseId, token });
    }
  }

  private async applyTask(job: Job, task: Task) {
    const session = await this.grades.db.startSession();
    try {
      await session.withTransaction(async () => {
        const claim = await this.tasks.updateOne(
          { _id: task._id, state: 'pending' },
          { $set: { state: 'applied' } },
          { session },
        );
        if (!claim.matchedCount) return;
        if (task.kind === 'control') {
          await this.academics.controlReleases.applyPointsScaleToRelease(
            task.sourceId,
            job.actorId,
            session,
          );
          await this.academics.bumpPublicationRevision(session);
          return;
        }
        const historical = task.historical!;
        const marks = await this.historicalMarks(job.scope, session, {
          studentId: historical.studentId,
          courseId: historical.courseId,
        }).toArray();
        if (markFingerprint(marks) !== historical.fingerprint)
          throw new ConflictException('SCALE_PREVIEW_STALE');
        // Stamp every contributing mark so a concurrent edit to any component
        // conflicts with this transaction and forces a fresh fingerprint check.
        const updated = await this.grades.updateMany(
          { _id: { $in: marks.map(({ _id }) => _id) }, ...historicalFilter },
          {
            $set: {
              officialPointsScaleVersion: OFFICIAL_POINTS_SCALE_VERSION,
            },
          },
          { session },
        );
        if (updated.matchedCount !== marks.length)
          throw new ConflictException('SCALE_PREVIEW_STALE');
        await this.academics.bumpPublicationRevision(session);
      });
    } catch (error) {
      if (
        !(error instanceof ConflictException) ||
        error.message !== 'SCALE_PREVIEW_STALE'
      )
        throw error;
      await this.tasks.updateOne(
        { _id: task._id, state: 'pending' },
        { $set: { state: 'stale' } },
      );
    } finally {
      await session.endSession();
    }
  }
}
