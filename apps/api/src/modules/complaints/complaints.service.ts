import {
  measureDatabaseStage,
  measureSynchronousStage,
} from '../../core/metrics/request-query-context';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types } from 'mongoose';
import { Complaint, ComplaintDocument } from './schemas/complaint.schema';
import {
  SystemSettings,
  SystemSettingsDocument,
} from './schemas/system-settings.schema';
import {
  CreateComplaintDto,
  ComplaintDepartment,
  ComplaintType,
  PublicCreateComplaintDto,
  ReplyComplaintDto,
  UpdateComplaintStatusDto,
  UpdateSystemSettingsDto,
  QueryComplaintDto,
  PublicQueryComplaintDto,
  PublicReplyComplaintDto,
} from './dto/complaint.dto';
import { User, UserDocument } from '../users/schemas/user.schema';
import {
  buildPaginationOptions,
  createPaginatedResult,
} from '../../common/utils/pagination.util';
import { normalizeSearchTerm } from '../../common/utils/search.util';
import { AppLoggerService } from '../../core/logger/logger.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  formatStaffDisplayName,
  getComplaintIntakeStatus,
} from '@student-portal/shared';
import { defaultPasswordHasher } from '../../security/password-hasher';
import { randomUUID } from 'node:crypto';
import { isEmail } from 'class-validator';
import { resolveEmailLanguage } from '../emails/templates/email-content';

@Injectable()
export class ComplaintsService {
  constructor(
    @InjectModel(Complaint.name)
    private complaintModel: Model<ComplaintDocument>,
    @InjectModel(SystemSettings.name)
    private settingsModel: Model<SystemSettingsDocument>,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    private logger: AppLoggerService,
    private notificationsService: NotificationsService,
  ) {}

  // Resolves settings singleton, creates if not exists
  async getSettings(): Promise<SystemSettingsDocument> {
    let settings = await this.settingsModel.findOne();
    if (!settings) {
      settings = new this.settingsModel({
        complaintsSystemOpen: true,
        blacklistedStudentCodes: [],
      });
      await settings.save();
    }
    return settings;
  }

  async updateSettings(
    dto: UpdateSystemSettingsDto,
    adminId: string,
  ): Promise<SystemSettingsDocument> {
    const settings = await this.getSettings();
    const { complaintOpenAt, complaintCloseAt, ...changes } = dto;
    const update: Partial<SystemSettings> = {
      ...changes,
      updatedBy: new Types.ObjectId(adminId),
    };
    const filter: FilterQuery<SystemSettingsDocument> = { _id: settings._id };
    if (complaintOpenAt !== undefined || complaintCloseAt !== undefined) {
      const changesOpening = complaintOpenAt !== undefined;
      const changesClosing = complaintCloseAt !== undefined;
      const opening = changesOpening
        ? complaintOpenAt === null
          ? null
          : new Date(complaintOpenAt)
        : settings.complaintOpenAt;
      const closing = changesClosing
        ? complaintCloseAt === null
          ? null
          : new Date(complaintCloseAt)
        : settings.complaintCloseAt;
      if (opening && closing && closing <= opening) {
        throw new BadRequestException(
          'وقت إغلاق استقبال الشكاوى يجب أن يكون بعد وقت الفتح',
        );
      }

      if (changesOpening) update.complaintOpenAt = opening;
      if (changesClosing) update.complaintCloseAt = closing;
      filter.complaintOpenAt = settings.complaintOpenAt ?? null;
      filter.complaintCloseAt = settings.complaintCloseAt ?? null;
    }
    const savedSettings = await this.settingsModel.findOneAndUpdate(
      filter,
      { $set: update },
      { new: true, runValidators: true },
    );
    if (!savedSettings) {
      throw new ConflictException(
        'تغيّرت مواعيد الاستقبال. حدّث الصفحة وحاول مرة أخرى.',
      );
    }
    this.logger.log('Complaint settings updated', {
      context: ComplaintsService.name,
      adminId,
      complaintsSystemOpen: savedSettings.complaintsSystemOpen,
      complaintOpenAt: savedSettings.complaintOpenAt?.toISOString(),
      complaintCloseAt: savedSettings.complaintCloseAt?.toISOString(),
      blacklistedStudentCodesCount:
        savedSettings.blacklistedStudentCodes.length,
    });

    return savedSettings;
  }

  async create(
    dto: CreateComplaintDto,
    studentId: string,
    acceptLanguage?: string,
  ): Promise<ComplaintDocument> {
    const isEn = acceptLanguage?.toLowerCase().startsWith('en');
    // 1. Fetch student info
    const student = await this.userModel.findById(studentId);
    if (!student || student.role !== 'student') {
      throw new BadRequestException(
        isEn ? 'Student not found' : 'الطالب غير موجود',
      );
    }

    return this.createForStudent(dto, student, undefined, acceptLanguage);
  }

  async createPublic(
    dto: PublicCreateComplaintDto,
    acceptLanguage?: string,
  ): Promise<ComplaintDocument> {
    const isEn = acceptLanguage?.toLowerCase().startsWith('en');
    const student = await this.userModel
      .findOne({
        role: 'student',
        studentCode: dto.studentCode.trim(),
        isActive: true,
      })
      .select('+nationalIdHash');

    const nationalIdMatches = student
      ? student.nationalIdHash
        ? await defaultPasswordHasher.verify(
            dto.nationalId,
            student.nationalIdHash,
          )
        : student.nationalId === dto.nationalId
      : false;

    if (!student || !nationalIdMatches) {
      this.logger.warn(
        'Public complaint rejected: identity verification failed',
        {
          context: ComplaintsService.name,
          studentCode: dto.studentCode,
        },
      );
      throw new BadRequestException(
        isEn
          ? 'Student information could not be verified'
          : 'تعذر التحقق من صحة بيانات الطالب أو الرقم القومي',
      );
    }

    return this.createForStudent(
      dto,
      student,
      {
        requesterName: dto.requesterName,
        contactPhone: dto.contactPhone,
        contactEmail: dto.contactEmail,
        nationalId: dto.nationalId,
        nationalIdMasked: this.maskNationalId(dto.nationalId),
      },
      acceptLanguage,
    );
  }

  private async createForStudent(
    dto: CreateComplaintDto,
    student: UserDocument,
    publicContact?: {
      requesterName?: string;
      contactPhone?: string;
      contactEmail?: string;
      nationalId?: string;
      nationalIdMasked?: string;
    },
    acceptLanguage?: string,
  ): Promise<ComplaintDocument> {
    const isEn = acceptLanguage?.toLowerCase().startsWith('en');
    // 1. Validate system settings status
    const settings = await this.getSettings();
    const intakeStatus = getComplaintIntakeStatus(settings);
    if (intakeStatus === 'closed') {
      throw new BadRequestException(
        isEn
          ? 'Complaints system is currently closed by the administration'
          : 'منظومة الشكاوى مغلقة حالياً من قبل إدارة المعهد',
      );
    }

    if (intakeStatus === 'scheduled') {
      throw new BadRequestException(
        isEn
          ? 'Complaints submission period has not started yet'
          : 'لم يبدأ وقت استقبال الشكاوى بعد',
      );
    }
    if (intakeStatus === 'expired') {
      throw new BadRequestException(
        isEn
          ? 'The complaints submission window has ended'
          : 'انتهت فترة استقبال الشكاوى',
      );
    }

    // 2. Rolling 24-hour complaint limit (defaults to 3, or configurable 2-3 in settings)
    const maxDaily = settings.complaintDailyLimit ?? 3;
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentTickets = await this.complaintModel
      .find({
        studentId: student._id,
        createdAt: { $gte: twentyFourHoursAgo },
      })
      .sort({ createdAt: 1 })
      .select('createdAt')
      .lean();

    if (recentTickets.length >= maxDaily) {
      const oldestTicket = recentTickets[0];
      const oldestTime = oldestTicket?.createdAt
        ? new Date(oldestTicket.createdAt).getTime()
        : Date.now();
      const expiryTime = new Date(oldestTime + 24 * 60 * 60 * 1000);
      const remainingMs = Math.max(0, expiryTime.getTime() - Date.now());
      const remainingHours = Math.floor(remainingMs / (1000 * 60 * 60));
      const remainingMinutes = Math.ceil(
        (remainingMs % (1000 * 60 * 60)) / (1000 * 60),
      );

      const timeRemainingStr =
        remainingHours > 0
          ? `${remainingHours} ساعة و ${remainingMinutes} دقيقة`
          : `${remainingMinutes} دقيقة`;

      const timeRemainingStrEn =
        remainingHours > 0
          ? `${remainingHours}h ${remainingMinutes}m`
          : `${remainingMinutes}m`;

      this.logger.warn('24-hour complaint limit reached', {
        context: ComplaintsService.name,
        studentId: String(student._id),
        studentCode: student.studentCode,
        todayCount: recentTickets.length,
        maxDaily,
      });

      throw new BadRequestException(
        isEn
          ? `You reached the limit of ${maxDaily} complaints per 24 hours. You can submit again in ${timeRemainingStrEn}.`
          : `لقد وصلت للحد الأقصى من البلاغات (${maxDaily} بلاغات خلال 24 ساعة). يمكنك تقديم بلاغ جديد بعد ${timeRemainingStr}.`,
      );
    }

    // 3. Validate student blacklist status
    if (settings.blacklistedStudentCodes.includes(student.studentCode || '')) {
      throw new BadRequestException(
        isEn
          ? 'Your account has been suspended from submitting new complaints'
          : 'تم إيقاف حسابك عن تقديم شكاوى أو بلاغات جديدة',
      );
    }

    const ticketNumber = await this.generateUniqueTicketNumber();

    const targetDept = dto.department ?? this.getDefaultDepartment(dto.type);
    const departmentMapping: Record<string, string> = {
      student_affairs: 'شؤون الطلاب',
      technical_support: 'الدعم الفني',
      finance: 'المالية',
      control: 'الكنترول',
      academic_advising: 'الإرشاد الأكاديمي',
    };
    const assignedGroup = departmentMapping[targetDept];

    let autoAssignedStaffId: Types.ObjectId | undefined;
    let autoAssignedStaffName: string | undefined;

    const deptAssignment = settings.departmentStaffAssignments?.[targetDept];
    if (deptAssignment?.staffId) {
      try {
        const staffUser = await this.userModel.findOne({
          _id: new Types.ObjectId(deptAssignment.staffId),
          role: { $in: ['admin', 'staff'] },
          isActive: true,
        });
        if (staffUser) {
          autoAssignedStaffId = new Types.ObjectId(String(staffUser._id));
          autoAssignedStaffName = staffUser.name;
        }
      } catch (err) {
        this.logger.warn(
          `Could not auto-assign staff for dept ${targetDept}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const newTicket = new this.complaintModel({
      ticketNumber,
      studentId: student._id,
      studentCode: student.studentCode,
      studentName: student.name,
      requesterName: publicContact?.requesterName ?? student.name,
      contactPhone: publicContact?.contactPhone ?? student.phone,
      contactEmail:
        publicContact?.contactEmail ||
        (student.googleId && !student.googleLinkPending
          ? student.googleEmail
          : undefined),
      notificationLocale: resolveEmailLanguage(acceptLanguage),
      nationalId: publicContact?.nationalId ?? student.nationalId,
      nationalIdMasked:
        publicContact?.nationalIdMasked ??
        student.nationalIdMasked ??
        (student.nationalId
          ? this.maskNationalId(student.nationalId)
          : undefined),
      type: dto.type,
      department: targetDept,
      assignedGroup,
      assignedStaffId: autoAssignedStaffId,
      assignedStaffName: autoAssignedStaffName,
      title: dto.title,
      description: dto.description,
      priority: dto.priority || 'medium',
      status: 'open',
      replies: [],
      internalNotes: [],
      screenshotUrl: dto.screenshotUrl || dto.screenshot,
      statusHistory: [
        {
          fromStatus: 'new',
          toStatus: 'open',
          changedByName: 'system',
          changedAt: new Date(),
        },
      ],
    });

    const savedTicket = await newTicket.save();
    this.logger.log('Complaint ticket created', {
      context: ComplaintsService.name,
      ticketId: String(savedTicket._id),
      ticketNumber: savedTicket.ticketNumber,
      studentId: String(student._id),
      studentCode: student.studentCode,
      type: savedTicket.type,
      department: savedTicket.department,
      priority: savedTicket.priority,
    });

    return savedTicket;
  }

  private maskNationalId(nationalId: string): string {
    return `${nationalId.slice(0, 3)}********${nationalId.slice(-3)}`;
  }

  /** Count how many tickets a student has created today (since midnight UTC) */
  private async countTodayTickets(studentId: string): Promise<number> {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    return this.complaintModel.countDocuments({
      studentId: new Types.ObjectId(studentId),
      createdAt: { $gte: startOfToday },
    });
  }

  private getDefaultDepartment(type: ComplaintType): ComplaintDepartment {
    const departmentByType: Record<ComplaintType, ComplaintDepartment> = {
      complaint: 'student_affairs',
      technical_issue: 'technical_support',
      academic: 'academic_advising',
      financial: 'finance',
      facility: 'student_affairs',
      other: 'student_affairs',
    };

    return departmentByType[type];
  }

  private async generateUniqueTicketNumber(): Promise<string> {
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');

    for (let attempt = 0; attempt < 5; attempt++) {
      const randomSuffix = Math.floor(1000 + Math.random() * 9000);
      const ticketNumber = `TKT-${dateStr}-${randomSuffix}`;
      const existing = await this.complaintModel.exists({ ticketNumber });
      if (!existing) {
        return ticketNumber;
      }
    }

    throw new BadRequestException('Could not generate a unique ticket number');
  }

  async findAll(query: QueryComplaintDto) {
    const { page, limit, skip } = buildPaginationOptions(query);
    const filter: FilterQuery<ComplaintDocument> = {};

    if (query.search) {
      const search = normalizeSearchTerm(query.search);
      filter.$or = [
        { ticketNumber: { $regex: search, $options: 'i' } },
        { studentCode: { $regex: search, $options: 'i' } },
        { studentName: { $regex: search, $options: 'i' } },
        { title: { $regex: search, $options: 'i' } },
      ];
    }

    if (query.status) {
      filter.status = query.status;
    }

    if (query.type) {
      filter.type = query.type;
    }

    if (query.priority) {
      filter.priority = query.priority;
    }

    if (query.assignedGroup) {
      filter.assignedGroup = query.assignedGroup;
    }

    if (query.department) {
      filter.department = query.department;
    }

    if (query.assignedStaffId) {
      filter.assignedStaffId = new Types.ObjectId(query.assignedStaffId);
    }

    if (query.dateFrom || query.dateTo) {
      filter.createdAt = {};
      if (query.dateFrom) {
        filter.createdAt.$gte = new Date(query.dateFrom);
      }
      if (query.dateTo) {
        filter.createdAt.$lte = new Date(query.dateTo);
      }
    }

    const [items, total] = await Promise.all([
      measureDatabaseStage('complaints.page', () =>
        this.complaintModel
          .find(filter)
          .select(
            query.view === 'summary'
              ? '-description -screenshotUrl -replies -internalNotes -statusHistory'
              : '-screenshotUrl',
          )
          .sort({ createdAt: -1, _id: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
      ),
      measureDatabaseStage('complaints.count', () =>
        this.complaintModel.countDocuments(filter),
      ),
    ]);

    const missingNationalIds = [
      ...new Set(
        items
          .filter((i) => !i.nationalId && i.studentId)
          .map((i) => i.studentId.toString()),
      ),
    ];
    if (query.view !== 'summary' && missingNationalIds.length > 0) {
      const students = await measureDatabaseStage('complaints.enrichment', () =>
        this.userModel
          .find({ _id: { $in: missingNationalIds } })
          .select({ _id: 1, nationalId: 1 })
          .lean(),
      );
      measureSynchronousStage('complaints.transformation', () => {
        const studentMap = new Map(
          students.map((s) => [s._id.toString(), s.nationalId]),
        );
        items.forEach((item) => {
          if (!item.nationalId && item.studentId) {
            const nid = studentMap.get(item.studentId.toString());
            if (nid) {
              item.nationalId = nid;
            }
          }
        });
      });
    }

    return createPaginatedResult(
      await this.withStaffNames(items),
      total,
      page,
      limit,
    );
  }

  async getStats() {
    const countWhen = (condition: Record<string, unknown>) => ({
      $sum: { $cond: [condition, 1, 0] },
    });
    const [summary] = await this.complaintModel
      .aggregate<{
        total: number;
        open: number;
        review: number;
        working: number;
        resolved: number;
        closed: number;
        technical: number;
        complaints: number;
        high: number;
        avgResolutionMs: number | null;
      }>([
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            open: countWhen({ $eq: ['$status', 'open'] }),
            review: countWhen({ $eq: ['$status', 'in_review'] }),
            working: countWhen({ $eq: ['$status', 'in_progress'] }),
            resolved: countWhen({ $eq: ['$status', 'resolved'] }),
            closed: countWhen({ $eq: ['$status', 'closed'] }),
            technical: countWhen({
              $in: ['$type', ['technical_issue', 'facility']],
            }),
            complaints: countWhen({ $eq: ['$type', 'complaint'] }),
            high: countWhen({ $in: ['$priority', ['high', 'urgent']] }),
            avgResolutionMs: {
              $avg: {
                $cond: [
                  { $in: ['$status', ['resolved', 'closed']] },
                  { $max: [0, { $subtract: ['$updatedAt', '$createdAt'] }] },
                  null,
                ],
              },
            },
          },
        },
        { $project: { _id: 0 } },
      ])
      .option({ maxTimeMS: 5000 });
    return (
      summary ?? {
        total: 0,
        open: 0,
        review: 0,
        working: 0,
        resolved: 0,
        closed: 0,
        technical: 0,
        complaints: 0,
        high: 0,
        avgResolutionMs: null,
      }
    );
  }

  async findByStudent(
    studentId: string,
    query: QueryComplaintDto = {},
    studentCode?: string,
  ) {
    const { page, limit, skip } = buildPaginationOptions(query);
    const student = studentCode
      ? { studentCode }
      : await this.userModel.findById(studentId).select('studentCode').lean();
    const filter: any = {
      $or: [
        { studentId: new Types.ObjectId(studentId) },
        { studentId: studentId },
      ],
    };
    if (student?.studentCode) {
      filter.$or.push({ studentCode: student.studentCode });
    }
    if (query.search?.trim()) {
      const term = query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$and = [
        {
          $or: ['ticketNumber', 'title', 'status', 'type'].map((field) => ({
            [field]: { $regex: term, $options: 'i' },
          })),
        },
      ];
    }
    const [items, total] = await Promise.all([
      this.complaintModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.complaintModel.countDocuments(filter),
    ]);
    return createPaginatedResult(
      await this.withStaffNames(items),
      total,
      page,
      limit,
    );
  }

  private async withStaffNames<
    T extends Pick<Complaint, 'assignedStaffId' | 'replies'>,
  >(tickets: T[]) {
    const ids = new Set<string>();
    for (const ticket of tickets) {
      if (ticket.assignedStaffId) ids.add(String(ticket.assignedStaffId));
      for (const reply of ticket.replies ?? []) {
        if (reply.senderRole !== 'student' && reply.senderId)
          ids.add(String(reply.senderId));
      }
    }
    const validIds = [...ids].filter((id) => Types.ObjectId.isValid(id));
    const staff = validIds.length
      ? await this.userModel
          .find({ _id: { $in: validIds }, role: { $in: ['admin', 'staff'] } })
          .select('name nameAr role staffType titlePrefix')
          .lean()
      : [];
    const staffById = new Map(
      staff.map((person) => [String(person._id), person]),
    );

    return tickets.map(({ replies, ...ticket }) => {
      const assignee = staffById.get(String(ticket.assignedStaffId));
      return {
        ...ticket,
        assignedStaffNameAr: assignee
          ? formatStaffDisplayName(assignee, 'ar')
          : undefined,
        assignedStaffNameEn: assignee
          ? formatStaffDisplayName(assignee, 'en')
          : undefined,
        replies: replies?.map((reply) => {
          const sender =
            reply.senderRole === 'student'
              ? undefined
              : staffById.get(String(reply.senderId));
          return {
            ...reply,
            senderNameAr: sender
              ? formatStaffDisplayName(sender, 'ar')
              : undefined,
            senderNameEn: sender
              ? formatStaffDisplayName(sender, 'en')
              : undefined,
          };
        }),
      };
    });
  }

  async getAdminDetail(id: string) {
    const ticket = await this.findOne(id);
    const [detail] = await this.withStaffNames([ticket.toObject()]);
    return detail;
  }

  async findAssignableStaff() {
    return this.userModel
      .find({
        role: { $in: ['admin', 'staff'] },
        isActive: true,
      })
      .select('_id name nameAr email role staffType titlePrefix permissions')
      .sort({ role: 1, name: 1 })
      .lean();
  }

  async findOne(
    id: string,
    includeDeliveryState = false,
  ): Promise<ComplaintDocument> {
    const query = this.complaintModel.findById(id);
    const ticket = await (includeDeliveryState
      ? query.select('+replyEmailEvents')
      : query);
    if (!ticket) {
      throw new NotFoundException('الشكوى غير موجودة'); // Ticket not found
    }
    if (!ticket.nationalId && ticket.studentId) {
      const student = await this.userModel
        .findById(ticket.studentId)
        .select('+nationalId')
        .lean();
      if (student?.nationalId) {
        ticket.nationalId = student.nationalId;
      }
    }
    return ticket;
  }

  async updateStatus(
    id: string,
    dto: UpdateComplaintStatusDto,
    actorId?: string,
  ): Promise<ComplaintDocument> {
    const ticket = await this.findOne(id);

    let actor: UserDocument | null = null;
    if (actorId) {
      actor = await this.userModel.findById(actorId);
    }

    if (dto.status && ticket.status !== dto.status) {
      ticket.statusHistory.push({
        fromStatus: ticket.status,
        toStatus: dto.status,
        changedBy: actor ? new Types.ObjectId(String(actor._id)) : undefined,
        changedByName: actor?.name,
        changedAt: new Date(),
      });
      ticket.status = dto.status;
    }
    if (dto.priority) {
      ticket.priority = dto.priority;
    }
    if (dto.assignedGroup !== undefined) {
      ticket.assignedGroup = dto.assignedGroup || undefined;
    }
    if (dto.department) {
      ticket.department = dto.department;
    }
    if (dto.assignedStaffId) {
      const assignedStaff = await this.userModel.findOne({
        _id: new Types.ObjectId(dto.assignedStaffId),
        role: { $in: ['admin', 'staff'] },
        isActive: true,
      });

      if (!assignedStaff) {
        throw new BadRequestException('الموظف المسؤول غير موجود');
      }

      ticket.assignedStaffId = new Types.ObjectId(String(assignedStaff._id));
      ticket.assignedStaffName = assignedStaff.name;
    }
    if (dto.internalNote?.trim()) {
      if (!actor) {
        throw new BadRequestException('المستخدم غير موجود');
      }
      ticket.internalNotes.push({
        authorId: new Types.ObjectId(String(actor._id)),
        authorName: actor.name,
        message: dto.internalNote.trim(),
        createdAt: new Date(),
      });
    }
    const savedTicket = await ticket.save();
    this.logger.log('Complaint ticket updated', {
      context: ComplaintsService.name,
      ticketId: id,
      ticketNumber: savedTicket.ticketNumber,
      actorId,
      status: savedTicket.status,
      priority: savedTicket.priority,
      department: savedTicket.department,
      assignedGroup: savedTicket.assignedGroup,
      assignedStaffId: savedTicket.assignedStaffId
        ? String(savedTicket.assignedStaffId)
        : undefined,
      hasInternalNote: Boolean(dto.internalNote?.trim()),
    });

    if (dto.status) {
      try {
        const statusLabelAr =
          dto.status === 'open'
            ? 'مفتوحة'
            : dto.status === 'in_progress'
              ? 'قيد المعالجة'
              : 'مغلقة';
        const statusLabelEn =
          dto.status === 'open'
            ? 'Open'
            : dto.status === 'in_progress'
              ? 'In Progress'
              : 'Closed';
        await this.notificationsService.sendNotification(
          {
            targetType: 'student',
            targetStudentCode: savedTicket.studentCode,
            title: 'تحديث حالة الشكوى | Complaint Status',
            body: `تم تحديث حالة الشكوى رقم #${savedTicket.ticketNumber} إلى: ${statusLabelAr} (${statusLabelEn})`,
          },
          String(actorId || 'system'),
        );
      } catch (err) {
        this.logger.error(
          'Failed to send status update notification',
          err instanceof Error ? err.stack : String(err),
        );
      }
    }

    return savedTicket;
  }

  async addReply(
    id: string,
    dto: ReplyComplaintDto,
    senderId: string,
    senderRole: 'admin' | 'staff' | 'student',
  ): Promise<ComplaintDocument> {
    const ticket = await this.findOne(id, true);

    // Validate student owns ticket if sender is student
    if (senderRole === 'student' && ticket.studentId.toString() !== senderId) {
      throw new ForbiddenException('غير مصرح بالرد على هذه الشكوى'); // Not authorized
    }

    if (senderRole === 'student') {
      const todayReplyCount = await this.countTodayStudentReplies(senderId);
      if (todayReplyCount >= 3) {
        throw new BadRequestException(
          'You have reached the daily reply limit (3 messages). Please try again tomorrow.',
        );
      }
    }

    if (ticket.status === 'closed') {
      throw new BadRequestException('لا يمكن إضافة رد على تذكرة مغلقة');
    }

    const sender = await this.userModel.findById(senderId);
    if (!sender) {
      throw new NotFoundException('المستخدم غير موجود');
    }

    ticket.replies.push({
      senderId: new Types.ObjectId(String(sender._id)),
      senderName: sender.name,
      senderRole,
      message: dto.message,
      createdAt: new Date(),
    });

    if (
      senderRole !== 'student' &&
      process.env.COMPLAINT_REPLY_EMAILS_ENABLED === 'true'
    ) {
      let recipient = ticket.contactEmail?.trim().toLowerCase() || '';
      if (!recipient) {
        const owner = await this.userModel.findById(ticket.studentId);
        if (owner?.googleId && !owner.googleLinkPending) {
          recipient = owner.googleEmail?.trim().toLowerCase() || '';
        }
      }
      if (isEmail(recipient)) {
        ticket.replyEmailEvents ??= [];
        ticket.replyEmailEvents.push({
          eventKey: `complaint-reply-${randomUUID()}`,
          to: recipient,
          lang: ticket.notificationLocale ?? 'ar',
          status: 'pending',
          attempts: 0,
          createdAt: new Date(),
          nextAttemptAt: new Date(),
        });
      }
    }

    // Auto-update status to resolved/in-progress if admin replies, optional but premium touch
    if (senderRole !== 'student' && ticket.status === 'open') {
      ticket.statusHistory.push({
        fromStatus: ticket.status,
        toStatus: 'in_progress',
        changedBy: new Types.ObjectId(String(sender._id)),
        changedByName: sender.name,
        changedAt: new Date(),
      });
      ticket.status = 'in_progress';
    }

    const savedTicket = await ticket.save();
    this.logger.log('Complaint reply added', {
      context: ComplaintsService.name,
      ticketId: id,
      ticketNumber: savedTicket.ticketNumber,
      senderId,
      senderRole,
      replyCount: savedTicket.replies.length,
      status: savedTicket.status,
    });

    if (senderRole !== 'student') {
      try {
        await this.notificationsService.sendNotification(
          {
            targetType: 'student',
            targetStudentCode: savedTicket.studentCode,
            title: 'رد جديد على الشكوى | Complaint Reply',
            body: `تمت إضافة رد جديد على شكواك رقم #${savedTicket.ticketNumber}`,
          },
          senderId,
        );
      } catch (err) {
        this.logger.error(
          'Failed to send complaint reply notification',
          err instanceof Error ? err.stack : String(err),
        );
      }
    }

    return savedTicket;
  }

  private async countTodayStudentReplies(studentId: string): Promise<number> {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [result] = await this.complaintModel.aggregate<{ count: number }>([
      { $unwind: '$replies' },
      {
        $match: {
          'replies.senderId': new Types.ObjectId(studentId),
          'replies.senderRole': 'student',
          'replies.createdAt': { $gte: startOfToday },
        },
      },
      { $count: 'count' },
    ]);

    return result?.count ?? 0;
  }

  async delete(
    id: string,
    actorId: string,
  ): Promise<{ success: boolean; id: string }> {
    const deleted = await this.complaintModel.findByIdAndDelete(id).exec();
    if (!deleted) {
      throw new NotFoundException(`Complaint ticket #${id} not found`);
    }
    this.logger.warn(
      `Admin ${actorId} deleted complaint #${id} (${deleted.ticketNumber})`,
      'ComplaintsService',
    );
    return { success: true, id };
  }

  async bulkDelete(
    ids: string[],
    actorId: string,
  ): Promise<{ success: boolean; deletedCount: number }> {
    const validIds = ids
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));
    if (validIds.length === 0) {
      return { success: true, deletedCount: 0 };
    }
    const result = await this.complaintModel
      .deleteMany({ _id: { $in: validIds } })
      .exec();
    this.logger.warn(
      `Admin ${actorId} bulk deleted ${result.deletedCount} complaints`,
      'ComplaintsService',
    );
    return { success: true, deletedCount: result.deletedCount };
  }

  async clearAll(
    actorId: string,
  ): Promise<{ success: boolean; deletedCount: number }> {
    const result = await this.complaintModel.deleteMany({}).exec();
    this.logger.warn(
      `Admin ${actorId} purged all ${result.deletedCount} complaints`,
      'ComplaintsService',
    );
    return { success: true, deletedCount: result.deletedCount };
  }

  private async verifyPublicIdentity(studentCode: string, nationalId: string) {
    const student = await this.userModel
      .findOne({
        role: 'student',
        studentCode: studentCode.trim(),
        isActive: true,
      })
      .select('+nationalIdHash +nationalId');

    const nationalIdMatches = student
      ? student.nationalIdHash
        ? await defaultPasswordHasher.verify(
            nationalId.trim(),
            student.nationalIdHash,
          )
        : student.nationalId === nationalId.trim()
      : false;

    if (!student || !nationalIdMatches) {
      throw new BadRequestException(
        'بيانات التحقق غير صحيحة، يرجى التأكد من كود الطالب والرقم القومي / Verification failed',
      );
    }
    return student;
  }

  async queryPublicTicket(dto: PublicQueryComplaintDto) {
    const student = await this.verifyPublicIdentity(
      dto.studentCode,
      dto.nationalId,
    );

    const filter: FilterQuery<ComplaintDocument> = {
      studentCode: student.studentCode,
    };

    if (dto.ticketNumber?.trim()) {
      filter.ticketNumber = dto.ticketNumber.trim().toUpperCase();
    }

    const tickets = await this.complaintModel
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(50)
      .maxTimeMS(10_000)
      .lean();

    if (!tickets || tickets.length === 0) {
      if (dto.ticketNumber?.trim()) {
        throw new NotFoundException(
          'لم يتم العثور على تذكرة بهذا الرقم تخص بيانات هذا الطالب / Ticket not found',
        );
      }
      throw new NotFoundException(
        'لا توجد أي شكاوى أو بلاغات مسجلة لهذا الطالب / No tickets found',
      );
    }

    const [selectedTicket] = await this.withStaffNames([tickets[0]]);
    const mapDetail = (ticket: typeof selectedTicket) => ({
      _id: ticket._id,
      ticketNumber: ticket.ticketNumber,
      title: ticket.title,
      description: ticket.description,
      type: ticket.type,
      department: ticket.department,
      status: ticket.status,
      priority: ticket.priority,
      studentCode: ticket.studentCode,
      studentName: ticket.requesterName || ticket.studentName,
      assignedGroup: ticket.assignedGroup,
      assignedStaffName: ticket.assignedStaffName,
      assignedStaffNameAr: ticket.assignedStaffNameAr,
      assignedStaffNameEn: ticket.assignedStaffNameEn,
      screenshotUrl: ticket.screenshotUrl,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      replies: (ticket.replies || []).map((r) => ({
        senderName: r.senderName,
        senderNameAr: r.senderNameAr,
        senderNameEn: r.senderNameEn,
        senderRole: r.senderRole,
        message: r.message,
        createdAt: r.createdAt,
      })),
    });

    return {
      selectedTicket: mapDetail(selectedTicket),
      allTickets: tickets.map((t) => ({
        _id: t._id,
        ticketNumber: t.ticketNumber,
        title: t.title,
        status: t.status,
        priority: t.priority,
        department: t.department,
        createdAt: t.createdAt,
      })),
    };
  }

  async publicReply(dto: PublicReplyComplaintDto) {
    // A ticket reference and student code are not proof of ownership.
    if (!dto.nationalId)
      throw new BadRequestException('Identity verification is required');
    const student = await this.verifyPublicIdentity(
      dto.studentCode,
      dto.nationalId,
    );
    const formattedTicketNumber = dto.ticketNumber.trim().toUpperCase();
    const ticket = await this.complaintModel.findOne({
      ticketNumber: formattedTicketNumber,
    });

    if (!ticket) {
      throw new NotFoundException(
        'لم يتم العثور على تذكرة بهذا الرقم / Ticket not found',
      );
    }

    if (
      ticket.studentCode !== student.studentCode ||
      String(ticket.studentId) !== String(student._id)
    ) {
      throw new BadRequestException(
        'كود الطالب غير مطابق لبيانات التذكرة / Student code verification failed',
      );
    }

    if (ticket.status === 'closed') {
      throw new BadRequestException(
        'لا يمكن إضافة رد على تذكرة مغلقة / Ticket is closed',
      );
    }

    const sanitizedMessage = dto.message.trim();
    if (sanitizedMessage.length < 2 || sanitizedMessage.length > 500) {
      throw new BadRequestException(
        'نص الرد يجب أن يكون بين حرفين و 500 حرف كحد أقصى / Message must be between 2 and 500 characters',
      );
    }

    if (/<[^>]*>|javascript:|data:/i.test(sanitizedMessage)) {
      throw new BadRequestException(
        'نص الرد يحتوي على وسوم أو روابط غير مسموح بها / Invalid message content',
      );
    }

    const todayReplyCount = ticket.replies.filter(
      (r) =>
        r.senderRole === 'student' &&
        new Date(r.createdAt).toDateString() === new Date().toDateString(),
    ).length;

    if (todayReplyCount >= 5) {
      throw new BadRequestException(
        'لقد تجاوزت الحد الأقصى للردود اليومية (5 ردود) / Daily reply limit reached',
      );
    }

    const reply = {
      senderId: ticket.studentId,
      senderName: ticket.requesterName || ticket.studentName || 'الطالب',
      senderRole: 'student' as const,
      message: sanitizedMessage,
      createdAt: new Date(),
    };

    ticket.replies.push(reply);
    await ticket.save();

    return {
      success: true,
      replies: ticket.replies.map((r) => ({
        senderName: r.senderName,
        senderRole: r.senderRole,
        message: r.message,
        createdAt: r.createdAt,
      })),
    };
  }
}
