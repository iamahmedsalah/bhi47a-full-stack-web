import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import type { ClientSession, Model } from 'mongoose';
import {
  CONTROL_PARTIAL_REENTRY_STATUSES,
  CONTROL_SCORELESS_STATES,
  PERMISSIONS,
  computeCoursework,
  validateMark,
} from '@student-portal/shared';
import type { AuthenticatedUser } from '../../auth/types/authenticated-request';
import { Grade, type GradeDocument } from '../../grades/schemas/grade.schema';
import {
  StudentProfile,
  type StudentProfileDocument,
} from '../../students/schemas/student-profile.schema';
import { User, type UserDocument } from '../../users/schemas/user.schema';
import {
  ControlSheet,
  type ControlSheetDocument,
  type ControlSheetPartialCycle,
} from '../schemas/control-sheet.schema';
import {
  GradeAuditLog,
  type GradeAuditLogDocument,
} from '../schemas/grade-audit-log.schema';
import type {
  ApprovePartialEntryDto,
  OpenPartialEntryDto,
  ReturnPartialEntryDto,
  SubmitPartialEntryDto,
} from '../dto/control-partial.dto';
import { ControlAccessService } from './control-access.service';
import { ControlAttemptsService } from './control-attempts.service';
import { ControlSheetsService } from './control-sheets.service';
import { GradingSchemeService } from './grading-scheme.service';

const SCORELESS = CONTROL_SCORELESS_STATES as readonly string[];

function canReenterStatus(status: string, includeExcused: boolean) {
  return (
    status === 'absent' ||
    (includeExcused && CONTROL_PARTIAL_REENTRY_STATUSES.includes(status))
  );
}

export interface PartialCandidate {
  studentId: string;
  studentCode: string;
  name: string;
  nameAr: string | null;
  currentStatus: string | null;
  reasonKind: 'unentered' | 'absent' | 'excused' | 'incomplete';
  tuitionBlocked: boolean;
  tuitionStatus: string | null;
}

@Injectable()
export class ControlPartialEntryService {
  constructor(
    @InjectModel(ControlSheet.name)
    private readonly sheetModel: Model<ControlSheetDocument>,
    @InjectModel(Grade.name)
    private readonly gradeModel: Model<GradeDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(StudentProfile.name)
    private readonly profileModel: Model<StudentProfileDocument>,
    @InjectModel(GradeAuditLog.name)
    private readonly auditModel: Model<GradeAuditLogDocument>,
    private readonly access: ControlAccessService,
    private readonly sheets: ControlSheetsService,
    private readonly schemes: GradingSchemeService,
    private readonly attempts: ControlAttemptsService,
  ) {}

  private computePartialDigest(
    cycleId: string,
    schemeVersion: number,
    docs: Array<{
      studentId: Types.ObjectId | string;
      grade: number;
      status: string;
      rev?: number;
      attendanceMark?: number;
      quizzesMark?: number;
    }>,
  ): string {
    const normalized = [...docs]
      .sort((a, b) => String(a.studentId).localeCompare(String(b.studentId)))
      .map((d) => [
        String(d.studentId),
        d.grade,
        d.status,
        d.rev ?? 0,
        d.attendanceMark ?? null,
        d.quizzesMark ?? null,
      ]);
    return createHash('sha256')
      .update(JSON.stringify({ cycleId, schemeVersion, marks: normalized }))
      .digest('hex');
  }

  private assertCanReturnPartial(user: AuthenticatedUser) {
    this.access.assertPermission(user, PERMISSIONS.CONTROL_ACCESS);
    const caps = this.access.getCapabilities(user);
    if (!caps.canReturn) {
      throw new ForbiddenException('Insufficient permissions');
    }
  }

  async listCandidates(
    user: AuthenticatedUser,
    sheetId: string,
    includeExcused = false,
  ) {
    this.access.assertPermission(user, PERMISSIONS.CONTROL_SHEETS_VIEW);
    const { sheet, course } = await this.sheets.requireSheetInScope(
      user,
      sheetId,
    );
    if (sheet.locked) {
      throw new ConflictException({
        code: 'SHEET_LOCKED',
        message: 'الكشف مقفول حاليًا ولا يمكن فتح الرصد الجزئي عليه',
      });
    }
    if ((sheet.workflowState ?? 'DRAFT') !== 'APPROVED') {
      throw new ConflictException({
        code: 'PARTIAL_REQUIRES_APPROVED',
        message: 'يمكن فتح الرصد الجزئي فقط بعد اعتماد الكشف الأصلي (APPROVED)',
      });
    }

    const rosterIds = await this.sheets.getRosterStudentIds(
      course.code,
      sheet.academicYear,
      sheet.semester,
    );
    if (rosterIds.size === 0) {
      return {
        sheetId: String(sheet._id),
        revision: sheet.revision ?? 0,
        component: sheet.component,
        candidates: [] as PartialCandidate[],
      };
    }

    const rosterObjectIds = [...rosterIds].map((id) => new Types.ObjectId(id));
    const [grades, users, profiles] = await Promise.all([
      this.gradeModel
        .find({
          courseId: sheet.courseId,
          academicYear: sheet.academicYear,
          semester: sheet.semester,
          examType: sheet.component,
          studentId: { $in: rosterObjectIds },
          cleared: { $ne: true },
        })
        .select('studentId status cleared')
        .lean(),
      this.userModel
        .find({ _id: { $in: rosterObjectIds }, role: 'student' })
        .select('studentCode name nameAr')
        .lean(),
      this.profileModel
        .find({ userId: { $in: rosterObjectIds } })
        .select('userId isBlocked tuitionFeesStatus')
        .lean(),
    ]);

    const gradeByStudent = new Map(grades.map((g) => [String(g.studentId), g]));
    const profileByStudent = new Map(
      profiles.map((p) => [String(p.userId), p]),
    );

    const allowExcusedStates = includeExcused && sheet.component !== 'midterm';
    const candidates: PartialCandidate[] = [];

    for (const u of users) {
      const id = String(u._id);
      const grade = gradeByStudent.get(id);
      let reasonKind: PartialCandidate['reasonKind'] | null = null;
      if (!grade || grade.cleared) {
        reasonKind = 'unentered';
      } else if (grade.status === 'absent') {
        reasonKind = 'absent';
      } else if (
        allowExcusedStates &&
        (grade.status === 'excused' || grade.status === 'incomplete')
      ) {
        reasonKind = grade.status;
      }
      if (!reasonKind) continue;

      const profile = profileByStudent.get(id);
      candidates.push({
        studentId: id,
        studentCode: u.studentCode ?? '',
        name: u.name ?? '',
        nameAr: (u as { nameAr?: string }).nameAr ?? null,
        currentStatus: grade && !grade.cleared ? (grade.status ?? null) : null,
        reasonKind,
        tuitionBlocked: profile?.isBlocked === true,
        tuitionStatus: profile?.tuitionFeesStatus ?? null,
      });
    }

    candidates.sort((a, b) => a.studentCode.localeCompare(b.studentCode));

    return {
      sheetId: String(sheet._id),
      revision: sheet.revision ?? 0,
      component: sheet.component,
      candidates,
    };
  }

  async openPartial(
    user: AuthenticatedUser,
    sheetId: string,
    dto: OpenPartialEntryDto,
  ) {
    this.access.assertPermission(user, PERMISSIONS.CONTROL_PARTIAL_OPEN);
    const { sheet: targetSheet, course } =
      await this.sheets.requireSheetInScope(user, sheetId);
    const resolvedId = String(targetSheet._id);

    const uniqueStudentIds = [...new Set(dto.studentIds.map(String))];
    const session = await this.sheetModel.db.startSession();
    try {
      await session.withTransaction(async () => {
        const sheet = await this.sheetModel
          .findById(resolvedId)
          .session(session)
          .lean();
        if (!sheet) throw new NotFoundException('Sheet not found');
        if (sheet.locked) {
          throw new ConflictException({
            code: 'SHEET_LOCKED',
            message: 'الكشف مقفول ولا يمكن فتح الرصد الجزئي عليه',
          });
        }
        if ((sheet.workflowState ?? 'DRAFT') !== 'APPROVED') {
          throw new ConflictException({
            code: 'PARTIAL_REQUIRES_APPROVED',
            message: 'لا يمكن فتح الرصد الجزئي إلا على كشف معتمد (APPROVED)',
          });
        }
        if ((sheet.revision ?? 0) !== dto.expectedRevision) {
          throw new ConflictException('STALE_REVISION');
        }

        const studentObjectIds = uniqueStudentIds.map(
          (id) => new Types.ObjectId(id),
        );
        const rosterIds = await this.sheets.getRosterStudentIds(
          course.code,
          sheet.academicYear,
          sheet.semester,
          undefined,
          session,
        );
        const students = await this.userModel
          .find({ _id: { $in: studentObjectIds }, role: 'student' })
          .select('studentCode name')
          .session(session)
          .lean();
        const studentById = new Map(students.map((s) => [String(s._id), s]));

        const heldProfiles = await this.profileModel
          .find({
            userId: { $in: [...rosterIds].map((id) => new Types.ObjectId(id)) },
            isBlocked: true,
          })
          .select('userId')
          .session(session)
          .lean();
        const heldSet = new Set(heldProfiles.map((p) => String(p.userId)));

        const existingGrades = await this.gradeModel
          .find({
            courseId: sheet.courseId,
            academicYear: sheet.academicYear,
            semester: sheet.semester,
            examType: sheet.component,
            studentId: {
              $in: [...new Set([...uniqueStudentIds, ...heldSet])].map(
                (id) => new Types.ObjectId(id),
              ),
            },
            cleared: { $ne: true },
          })
          .select('studentId status cleared')
          .session(session)
          .lean();
        const gradeByStudent = new Map(
          existingGrades.map((g) => [String(g.studentId), g]),
        );

        const allowExcused =
          Boolean(dto.includeExcused) && sheet.component !== 'midterm';

        for (const sid of uniqueStudentIds) {
          const student = studentById.get(sid);
          if (!student) {
            throw new BadRequestException(`Student not found: ${sid}`);
          }
          if (!rosterIds.has(sid)) {
            throw new BadRequestException(
              `الطالب ${student.studentCode ?? student.name} غير مسجل في هذا المقرر`,
            );
          }
          if (heldSet.has(sid)) {
            throw new ForbiddenException(
              `الطالب ${student.studentCode ?? student.name} محجوب ماليًا ولا يمكن فتح الرصد له قبل سداد المصروفات`,
            );
          }
          const existing = gradeByStudent.get(sid);
          if (existing && !canReenterStatus(existing.status, allowExcused)) {
            throw new ConflictException(
              `الطالب ${student.studentCode ?? student.name} لديه درجة/حالة مرصودة ومعتمدة بالفعل ولا يمكن تعديلها عبر الرصد الجزئي`,
            );
          }
        }

        const deferredStudentIds = [...heldSet]
          .filter((id) => {
            const existing = gradeByStudent.get(id);
            return !existing || canReenterStatus(existing.status, allowExcused);
          })
          .sort();
        if (uniqueStudentIds.length === 0 && deferredStudentIds.length === 0) {
          throw new BadRequestException(
            'يجب اختيار طالب أو وجود طالب غير مرصود له في انتظار رفع الحجب',
          );
        }

        const sanitizedStudentReasons: Record<string, string> = {};
        if (dto.studentReasons) {
          for (const sid of uniqueStudentIds) {
            const raw = dto.studentReasons[sid];
            if (typeof raw === 'string' && raw.trim()) {
              sanitizedStudentReasons[sid] = raw.trim().slice(0, 300);
            }
          }
        }

        const now = new Date();
        const openReason = dto.reason?.trim() || undefined;
        const partialCycle: ControlSheetPartialCycle = {
          cycleId: randomUUID(),
          phase: 'EDITING',
          revision: 0,
          allowedStudentIds: uniqueStudentIds,
          deferredStudentIds,
          includeExcused: allowExcused,
          ...(Object.keys(sanitizedStudentReasons).length > 0
            ? { studentReasons: sanitizedStudentReasons }
            : {}),
          ...(openReason ? { openReason } : {}),
          openedBy: user._id,
          openedAt: now,
        };

        const updated = await this.sheetModel.updateOne(
          {
            _id: sheet._id,
            locked: false,
            workflowState: 'APPROVED',
            revision: dto.expectedRevision,
          },
          {
            $set: {
              workflowState: 'PARTIAL_OPEN',
              partialCycle,
            },
            $inc: { revision: 1 },
          },
          { session },
        );
        if (updated.matchedCount !== 1) {
          throw new ConflictException('STALE_REVISION');
        }

        await this.auditModel.create(
          [
            {
              sheetId: sheet._id,
              courseId: sheet.courseId,
              academicYear: sheet.academicYear,
              semester: sheet.semester,
              component: sheet.component,
              action: 'PARTIAL_OPEN',
              source: 'GRID',
              actorId: new Types.ObjectId(user._id),
              oldValue: { workflowState: 'APPROVED' },
              newValue: {
                workflowState: 'PARTIAL_OPEN',
                cycleId: partialCycle.cycleId,
                allowedStudentIds: uniqueStudentIds,
                deferredStudentIds,
                studentCount: uniqueStudentIds.length,
              },
              reason: openReason,
              at: now,
            },
          ],
          { session },
        );
      });
    } finally {
      await session.endSession();
    }

    return this.sheets.getSheet(user, resolvedId);
  }

  async syncPartialEligibility(user: AuthenticatedUser, sheetId: string) {
    this.access.assertPermission(user, PERMISSIONS.CONTROL_SHEETS_VIEW);
    const { sheet, course } = await this.sheets.requireSheetInScope(
      user,
      sheetId,
    );
    if (sheet.locked || !sheet.partialCycle?.deferredStudentIds?.length) {
      return { changed: false, sheetRevision: sheet.revision ?? 0 };
    }
    const session = await this.sheetModel.db.startSession();
    try {
      return await session.withTransaction(async () => {
        const latest = await this.sheetModel
          .findById(sheet._id)
          .session(session)
          .lean();
        if (!latest) throw new NotFoundException('Sheet not found');
        const changed = await this.reconcileDeferredStudents(
          latest,
          course.code,
          user,
          session,
        );
        return {
          changed,
          sheetRevision: (latest.revision ?? 0) + Number(changed),
        };
      });
    } finally {
      await session.endSession();
    }
  }

  private async reconcileDeferredStudents(
    sheet: Pick<
      ControlSheetDocument,
      | '_id'
      | 'courseId'
      | 'academicYear'
      | 'semester'
      | 'component'
      | 'workflowState'
      | 'locked'
      | 'partialCycle'
    >,
    courseCode: string,
    user: AuthenticatedUser,
    session: ClientSession,
  ): Promise<boolean> {
    const cycle = sheet.partialCycle;
    const deferred = cycle?.deferredStudentIds;
    if (
      sheet.locked ||
      sheet.workflowState !== 'PARTIAL_OPEN' ||
      !deferred?.length ||
      !cycle
    ) {
      return false;
    }

    const ids = deferred.map((id) => new Types.ObjectId(id));
    const heldProfiles = await this.profileModel
      .find({ userId: { $in: ids }, isBlocked: true })
      .select('userId')
      .session(session)
      .lean();
    const held = new Set(heldProfiles.map(({ userId }) => String(userId)));
    if (deferred.every((id) => held.has(id))) return false;

    const roster = await this.sheets.getRosterStudentIds(
      courseCode,
      sheet.academicYear,
      sheet.semester,
      ids,
      session,
    );
    const existingMarks = await this.gradeModel
      .find({
        courseId: sheet.courseId,
        academicYear: sheet.academicYear,
        semester: sheet.semester,
        examType: sheet.component,
        studentId: { $in: ids },
        cleared: { $ne: true },
      })
      .select('studentId status')
      .session(session)
      .lean();
    const ineligible = new Set(
      existingMarks
        .filter(
          ({ status }) =>
            !canReenterStatus(status, cycle.includeExcused === true),
        )
        .map(({ studentId }) => String(studentId)),
    );
    const added = deferred.filter(
      (id) => !held.has(id) && roster.has(id) && !ineligible.has(id),
    );
    const waiting = deferred.filter((id) => held.has(id));

    const now = new Date();
    const returned =
      added.length > 0 &&
      ['IN_REVIEW', 'PENDING_APPROVAL'].includes(cycle.phase);
    const nextPhase = returned ? 'RETURNED' : cycle.phase;
    const reason = returned
      ? 'أعيدت دورة الرصد بعد رفع الحجب عن طلاب جدد'
      : undefined;
    const updated = await this.sheetModel.updateOne(
      {
        _id: sheet._id,
        locked: false,
        workflowState: 'PARTIAL_OPEN',
        'partialCycle.cycleId': cycle.cycleId,
        'partialCycle.revision': cycle.revision,
      },
      {
        $set: {
          'partialCycle.allowedStudentIds': [
            ...new Set([...cycle.allowedStudentIds, ...added]),
          ],
          'partialCycle.deferredStudentIds': waiting,
          'partialCycle.phase': nextPhase,
          ...(returned
            ? {
                'partialCycle.returnReason': reason,
                'partialCycle.returnedAt': now,
              }
            : {}),
        },
        ...(returned
          ? {
              $unset: {
                'partialCycle.submittedBy': '',
                'partialCycle.submittedAt': '',
                'partialCycle.submissionDigest': '',
                'partialCycle.reviewSubmittedBy': '',
                'partialCycle.reviewSubmittedAt': '',
                'partialCycle.returnedBy': '',
              },
            }
          : {}),
        $inc: { revision: 1, 'partialCycle.revision': 1 },
      },
      { session },
    );
    if (updated.matchedCount !== 1)
      throw new ConflictException('STALE_REVISION');
    await this.auditModel.create(
      [
        {
          sheetId: sheet._id,
          courseId: sheet.courseId,
          academicYear: sheet.academicYear,
          semester: sheet.semester,
          component: sheet.component,
          action: 'PARTIAL_ELIGIBILITY_SYNC',
          source: 'SYSTEM',
          actorId: new Types.ObjectId(user._id),
          oldValue: { phase: cycle.phase },
          newValue: {
            cycleId: cycle.cycleId,
            phase: nextPhase,
            addedStudentIds: added,
          },
          reason,
          at: now,
        },
      ],
      { session },
    );
    return true;
  }

  private async readPartialMarks(
    sheet: Pick<
      ControlSheet,
      'courseId' | 'academicYear' | 'semester' | 'component'
    >,
    cycle: ControlSheetPartialCycle,
    courseCode: string,
    allowMissing: boolean | undefined,
    session: ClientSession,
  ) {
    const scheme = await this.schemes.getScheme(
      String(sheet.courseId),
      sheet.academicYear,
      sheet.semester,
      session,
    );
    const rules = scheme.components.find(
      (component) => component.key === sheet.component,
    )!;
    const allowedIds = cycle.allowedStudentIds.map(
      (id) => new Types.ObjectId(id),
    );
    const roster = await this.sheets.getRosterStudentIds(
      courseCode,
      sheet.academicYear,
      sheet.semester,
      allowedIds,
      session,
    );
    const allDocs = await this.gradeModel
      .find({
        courseId: sheet.courseId,
        academicYear: sheet.academicYear,
        semester: sheet.semester,
        examType: sheet.component,
        studentId: { $in: allowedIds },
        cleared: { $ne: true },
      })
      .session(session)
      .sort({ studentId: 1 })
      .lean();
    // Opening another attempt keeps an already approved absence or excuse
    // until a new mark is actually entered.
    const docs = allDocs.filter(
      (doc) => doc.controlApprovedRev !== (doc.rev ?? 0),
    );
    if (
      docs.length > 0 &&
      (await this.profileModel
        .exists({
          userId: { $in: docs.map((doc) => doc.studentId) },
          isBlocked: true,
        })
        .session(session))
    ) {
      throw new ConflictException('PARTIAL_TUITION_BLOCKED');
    }

    const total = new Set([
      ...cycle.allowedStudentIds,
      ...(cycle.deferredStudentIds ?? []),
    ]).size;
    const missingCount = total - docs.length;
    const invalidCount = docs.filter(
      (doc) =>
        !roster.has(String(doc.studentId)) ||
        doc.maxGrade !== rules.max ||
        (!SCORELESS.includes(doc.status) &&
          Boolean(validateMark(doc.grade, rules))),
    ).length;
    if (invalidCount > 0 || (missingCount > 0 && allowMissing !== true)) {
      throw new ConflictException({
        code: 'PARTIAL_RESULT_INCOMPLETE',
        message: 'PARTIAL_RESULT_INCOMPLETE',
        details: {
          allowedCount: total,
          enteredCount: docs.length,
          missingCount,
          invalidCount,
        },
      });
    }
    if (
      sheet.component === 'coursework' &&
      docs.some(
        (doc) =>
          !doc.carriedFrom &&
          !SCORELESS.includes(doc.status) &&
          (computeCoursework(
            doc.attendanceMark as number,
            doc.quizzesMark as number,
          ) !== doc.grade ||
            (doc.attendanceMark ?? 0) > scheme.courseworkAttendanceMax ||
            (doc.quizzesMark ?? 0) > scheme.courseworkQuizzesMax),
      )
    ) {
      throw new ConflictException('COURSEWORK_BREAKDOWN_REQUIRED');
    }

    return { docs, allDocs, schemeVersion: scheme.version };
  }

  async submitPartial(
    user: AuthenticatedUser,
    sheetId: string,
    dto: SubmitPartialEntryDto,
    forApproval = false,
  ) {
    this.access.assertPermission(user, PERMISSIONS.CONTROL_ACCESS);
    this.access.assertPermission(
      user,
      forApproval
        ? PERMISSIONS.CONTROL_SHEETS_SUBMIT_APPROVAL
        : PERMISSIONS.CONTROL_SHEETS_SUBMIT,
    );
    const { sheet: targetSheet, course } =
      await this.sheets.requireSheetInScope(user, sheetId);
    await this.access.assertCourseGradeWrite(user, targetSheet.courseId);
    const resolvedId = String(targetSheet._id);
    const nextPhase = forApproval ? 'PENDING_APPROVAL' : 'IN_REVIEW';

    const session = await this.sheetModel.db.startSession();
    let eligibilityChanged = false;
    try {
      await session.withTransaction(async () => {
        const sheet = await this.sheetModel
          .findById(resolvedId)
          .session(session)
          .lean();
        if (!sheet) throw new NotFoundException('Sheet not found');
        if (sheet.locked) throw new ConflictException('SHEET_LOCKED');
        eligibilityChanged = await this.reconcileDeferredStudents(
          sheet,
          course.code,
          user,
          session,
        );
        if (eligibilityChanged) return;

        const cycle = sheet.partialCycle;
        const validPhases = forApproval
          ? ['IN_REVIEW']
          : ['EDITING', 'RETURNED'];
        if (
          sheet.workflowState !== 'PARTIAL_OPEN' ||
          !cycle ||
          !validPhases.includes(cycle.phase)
        )
          throw new ConflictException('INVALID_WORKFLOW_TRANSITION');
        if (cycle.revision !== dto.expectedPartialRevision)
          throw new ConflictException('STALE_REVISION');

        await this.schemes.freeze(
          String(sheet.courseId),
          sheet.academicYear,
          sheet.semester,
          session,
        );
        const { docs, schemeVersion } = await this.readPartialMarks(
          sheet,
          cycle,
          course.code,
          dto.allowMissing,
          session,
        );
        const now = new Date();
        const digest = forApproval
          ? this.computePartialDigest(cycle.cycleId, schemeVersion, docs)
          : undefined;
        const updated = await this.sheetModel.updateOne(
          {
            _id: sheet._id,
            locked: false,
            workflowState: 'PARTIAL_OPEN',
            'partialCycle.cycleId': cycle.cycleId,
            'partialCycle.revision': dto.expectedPartialRevision,
          },
          {
            $set: {
              'partialCycle.phase': nextPhase,
              ...(forApproval
                ? {
                    'partialCycle.reviewSubmittedBy': user._id,
                    'partialCycle.reviewSubmittedAt': now,
                    'partialCycle.submissionDigest': digest,
                  }
                : {
                    'partialCycle.submittedBy': user._id,
                    'partialCycle.submittedAt': now,
                  }),
            },
            $unset: { 'partialCycle.returnReason': '' },
            $inc: { 'partialCycle.revision': 1, revision: 1 },
          },
          { session },
        );
        if (updated.matchedCount !== 1)
          throw new ConflictException('STALE_REVISION');

        await this.auditModel.create(
          [
            {
              sheetId: sheet._id,
              courseId: sheet.courseId,
              academicYear: sheet.academicYear,
              semester: sheet.semester,
              component: sheet.component,
              action: forApproval ? 'PARTIAL_SUBMIT' : 'PARTIAL_SUBMIT_REVIEW',
              source: 'GRID',
              actorId: new Types.ObjectId(user._id),
              oldValue: { workflowState: 'PARTIAL_OPEN', phase: cycle.phase },
              newValue: {
                workflowState: 'PARTIAL_OPEN',
                phase: nextPhase,
                cycleId: cycle.cycleId,
                digest,
                allowedStudentIds: cycle.allowedStudentIds,
                allowMissing: dto.allowMissing === true,
              },
              reason: dto.reason?.trim() || undefined,
              at: now,
            },
          ],
          { session },
        );
      });
    } finally {
      await session.endSession();
    }

    if (eligibilityChanged) throw new ConflictException('STALE_REVISION');
    return this.sheets.getSheet(user, resolvedId);
  }

  async returnPartial(
    user: AuthenticatedUser,
    sheetId: string,
    dto: ReturnPartialEntryDto,
  ) {
    const { sheet: targetSheet } = await this.sheets.requireSheetInScope(
      user,
      sheetId,
    );
    this.assertCanReturnPartial(user);
    const resolvedId = String(targetSheet._id);

    const session = await this.sheetModel.db.startSession();
    try {
      await session.withTransaction(async () => {
        const sheet = await this.sheetModel
          .findById(resolvedId)
          .session(session)
          .lean();
        if (!sheet) throw new NotFoundException('Sheet not found');
        if (sheet.locked) throw new ConflictException('SHEET_LOCKED');
        const cycle = sheet.partialCycle;
        if (
          sheet.workflowState !== 'PARTIAL_OPEN' ||
          !cycle ||
          !['IN_REVIEW', 'PENDING_APPROVAL'].includes(cycle.phase)
        ) {
          throw new ConflictException('INVALID_WORKFLOW_TRANSITION');
        }
        if (cycle.revision !== dto.expectedPartialRevision) {
          throw new ConflictException('STALE_REVISION');
        }

        if (dto.returnTo === 'IN_REVIEW' && cycle.phase !== 'PENDING_APPROVAL')
          throw new ConflictException('INVALID_WORKFLOW_TRANSITION');
        if (cycle.phase === 'PENDING_APPROVAL' && dto.returnTo === 'RETURNED')
          this.access.assertPermission(user, PERMISSIONS.CONTROL_SHEETS_REOPEN);
        const nextPhase =
          cycle.phase === 'PENDING_APPROVAL' && dto.returnTo !== 'RETURNED'
            ? 'IN_REVIEW'
            : 'RETURNED';
        const now = new Date();
        const reason = dto.reason.trim();
        const updated = await this.sheetModel.updateOne(
          {
            _id: sheet._id,
            locked: false,
            workflowState: 'PARTIAL_OPEN',
            'partialCycle.cycleId': cycle.cycleId,
            'partialCycle.revision': dto.expectedPartialRevision,
          },
          {
            $set: {
              'partialCycle.phase': nextPhase,
              'partialCycle.returnReason': reason,
              'partialCycle.returnedBy': user._id,
              'partialCycle.returnedAt': now,
            },
            $unset: {
              'partialCycle.submissionDigest': '',
              'partialCycle.reviewSubmittedBy': '',
              'partialCycle.reviewSubmittedAt': '',
            },
            $inc: {
              'partialCycle.revision': 1,
              revision: 1,
            },
          },
          { session },
        );
        if (updated.matchedCount !== 1) {
          throw new ConflictException('STALE_REVISION');
        }

        await this.auditModel.create(
          [
            {
              sheetId: sheet._id,
              courseId: sheet.courseId,
              academicYear: sheet.academicYear,
              semester: sheet.semester,
              component: sheet.component,
              action: 'PARTIAL_RETURN',
              source: 'GRID',
              actorId: new Types.ObjectId(user._id),
              oldValue: {
                workflowState: 'PARTIAL_OPEN',
                phase: cycle.phase,
              },
              newValue: {
                workflowState: 'PARTIAL_OPEN',
                phase: nextPhase,
                cycleId: cycle.cycleId,
                allowedStudentIds: cycle.allowedStudentIds,
              },
              reason,
              at: now,
            },
          ],
          { session },
        );
      });
    } finally {
      await session.endSession();
    }

    return this.sheets.getSheet(user, resolvedId);
  }

  async approvePartial(
    user: AuthenticatedUser,
    sheetId: string,
    dto: ApprovePartialEntryDto,
  ) {
    const { sheet: targetSheet, course } =
      await this.sheets.requireSheetInScope(user, sheetId);
    this.access.assertPermission(
      user,
      targetSheet.component === 'final'
        ? PERMISSIONS.CONTROL_FINAL_APPROVE
        : PERMISSIONS.CONTROL_SHEETS_APPROVE,
    );
    const resolvedId = String(targetSheet._id);

    const session = await this.sheetModel.db.startSession();
    let eligibilityChanged = false;
    try {
      await session.withTransaction(async () => {
        const sheet = await this.sheetModel
          .findById(resolvedId)
          .session(session)
          .lean();
        if (!sheet) throw new NotFoundException('Sheet not found');
        if (sheet.locked) throw new ConflictException('SHEET_LOCKED');

        eligibilityChanged = await this.reconcileDeferredStudents(
          sheet,
          course.code,
          user,
          session,
        );
        if (eligibilityChanged) return;

        const cycle = sheet.partialCycle;
        if (
          sheet.workflowState !== 'PARTIAL_OPEN' ||
          cycle?.phase !== 'PENDING_APPROVAL'
        ) {
          throw new ConflictException('INVALID_WORKFLOW_TRANSITION');
        }
        if (cycle.revision !== dto.expectedPartialRevision) {
          throw new ConflictException('STALE_REVISION');
        }

        const {
          docs: allowedDocs,
          allDocs,
          schemeVersion,
        } = await this.readPartialMarks(
          sheet,
          cycle,
          course.code,
          dto.allowMissing,
          session,
        );
        const digest = this.computePartialDigest(
          cycle.cycleId,
          schemeVersion,
          allowedDocs,
        );
        const legacyDigest = !cycle.reviewSubmittedAt
          ? this.computePartialDigest(cycle.cycleId, schemeVersion, allDocs)
          : undefined;
        if (
          cycle.submissionDigest !== digest &&
          (!legacyDigest || cycle.submissionDigest !== legacyDigest)
        )
          throw new ConflictException('ROSTER_OR_SCHEME_CHANGED');

        if (sheet.component === 'final' && allowedDocs.length > 0) {
          await this.attempts.approve(
            sheet,
            sheet._id,
            user._id,
            dto.attemptReviewDigest,
            dto.keepPreviousStudentIds ?? [],
            session,
          );
        }

        if (allowedDocs.length > 0) {
          await this.gradeModel.updateMany(
            { _id: { $in: allowedDocs.map((doc) => doc._id) } },
            [
              {
                $set: {
                  controlManaged: true,
                  controlApprovedRev: { $ifNull: ['$rev', 0] },
                  controlApprovedStatus: { $ifNull: ['$status', 'present'] },
                },
              },
            ],
            { session },
          );
        }

        const approvedSet = new Set(
          allowedDocs.map((doc) => String(doc.studentId)),
        );
        const savedSet = new Set(allDocs.map((doc) => String(doc.studentId)));
        const remainingDeferred = (
          sheet.tuitionDeferredStudentIds ?? []
        ).filter((id) => !approvedSet.has(id));
        const deferredSet = new Set([
          ...remainingDeferred,
          ...(cycle.deferredStudentIds ?? []),
        ]);
        const remainingUnentered = [
          ...new Set([
            ...(sheet.unenteredStudentIds ?? []),
            ...cycle.allowedStudentIds.filter(
              (id) => !savedSet.has(id) && !deferredSet.has(id),
            ),
          ]),
        ].filter((id) => !approvedSet.has(id));

        const now = new Date();
        const updatedSheetResult = await this.sheetModel.updateOne(
          {
            _id: sheet._id,
            locked: false,
            workflowState: 'PARTIAL_OPEN',
            'partialCycle.cycleId': cycle.cycleId,
            'partialCycle.revision': dto.expectedPartialRevision,
          },
          {
            $set: {
              workflowState: 'APPROVED',
              partialCycle: null,
              approvedBy: new Types.ObjectId(user._id),
              approvedAt: now,
              unenteredStudentIds: remainingUnentered,
              tuitionDeferredStudentIds: [
                ...new Set([
                  ...remainingDeferred,
                  ...(cycle.deferredStudentIds ?? []).filter(
                    (id) => !savedSet.has(id),
                  ),
                ]),
              ],
            },
            $inc: { revision: 1 },
          },
          { session },
        );
        if (updatedSheetResult.matchedCount !== 1) {
          throw new ConflictException('STALE_REVISION');
        }

        await this.auditModel.create(
          [
            {
              sheetId: sheet._id,
              courseId: sheet.courseId,
              academicYear: sheet.academicYear,
              semester: sheet.semester,
              component: sheet.component,
              action: 'PARTIAL_APPROVE',
              source: 'GRID',
              actorId: new Types.ObjectId(user._id),
              oldValue: {
                workflowState: 'PARTIAL_OPEN',
                cycleId: cycle.cycleId,
              },
              newValue: {
                workflowState: 'APPROVED',
                cycleId: cycle.cycleId,
                allowedStudentIds: cycle.allowedStudentIds,
                allowMissing: dto.allowMissing === true,
                approvedMarks: allowedDocs.map((d) => ({
                  studentId: String(d.studentId),
                  score: d.grade,
                  status: d.status,
                  rev: d.rev ?? 0,
                })),
              },
              reason: dto.reason?.trim() || undefined,
              at: now,
            },
          ],
          { session },
        );
      });
    } finally {
      await session.endSession();
    }

    if (eligibilityChanged) throw new ConflictException('STALE_REVISION');
    return this.sheets.getSheet(user, resolvedId);
  }
}
