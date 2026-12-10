import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { ClientSession, FilterQuery, Model } from 'mongoose';
import { formatStaffDisplayName, PERMISSIONS } from '@student-portal/shared';
import {
  buildPaginationOptions,
  createPaginatedResult,
} from '../../../common/utils/pagination.util';
import { normalizeSearchTerm } from '../../../common/utils/search.util';
import type { AuthenticatedUser } from '../../auth/types/authenticated-request';
import { Course } from '../../courses/schemas/course.schema';
import { User } from '../../users/schemas/user.schema';
import {
  canManageCourseContent,
  canReadCourseContent,
} from '../../courses/utils/course-staff.util';
import type {
  QueryQuestionBankDto,
  SaveBankQuestionDto,
} from '../dto/question-bank.dto';
import {
  questionContentHash,
  questionImageIds,
  questionImagePlacementError,
  questionValidationError,
} from '../quiz-question.policy';
import { QuestionBankQuestion } from '../schemas/question-bank.schema';
import type { QuizQuestion } from '../schemas/quiz.schema';
import { QuizQuestionExcelService } from './quiz-question-excel.service';
import { QuizImageService } from './quiz-image.service';

function isDuplicate(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === 11000;
}

@Injectable()
export class QuestionBankService {
  constructor(
    @InjectModel(QuestionBankQuestion.name)
    private readonly bank: Model<QuestionBankQuestion>,
    @InjectModel(Course.name) private readonly courses: Model<Course>,
    private readonly excel: QuizQuestionExcelService,
    private readonly images: QuizImageService,
    @InjectModel(User.name) private readonly users: Model<User>,
  ) {}

  async authorize(courseId: string, user: AuthenticatedUser, write: boolean) {
    if (!Types.ObjectId.isValid(courseId))
      throw new BadRequestException('Invalid course ID');
    const course = await this.courses
      .findById(courseId)
      .select('+contentSupervisorId')
      .lean();
    if (!course) throw new NotFoundException('Course not found');
    const permission = write
      ? PERMISSIONS.QUIZZES_WRITE
      : PERMISSIONS.QUIZZES_READ;
    if (
      !canReadCourseContent(course, user) ||
      (user.role !== 'admin' && !user.permissions?.includes(permission))
    ) {
      throw new ForbiddenException(
        'Course is outside your question bank permissions',
      );
    }
    return course;
  }

  private validate(question: SaveBankQuestionDto) {
    const error = questionValidationError(question);
    if (error) throw new BadRequestException(error);
  }

  private insertFields(actorId: string, question: SaveBankQuestionDto) {
    const {
      type,
      text,
      options,
      correctOptionIndex,
      points,
      explanation,
      source,
      imageId,
      optionImages,
    } = question;
    const now = new Date();
    return {
      type,
      text: text.trim(),
      options: options.map((option) => option.trim()),
      correctOptionIndex,
      points,
      explanation: explanation?.trim(),
      imageId,
      optionImages,
      source: source ?? 'manual',
      createdBy: new Types.ObjectId(actorId),
      isArchived: false,
      createdAt: now,
      updatedAt: now,
    };
  }

  async list(
    courseId: string,
    user: AuthenticatedUser,
    query: QueryQuestionBankDto,
  ) {
    const archived = query.status === 'archived';
    const course = await this.authorize(courseId, user, archived);
    const ownArchiveOnly =
      archived &&
      !canManageCourseContent(
        course,
        user,
        undefined,
        PERMISSIONS.QUIZZES_WRITE,
      );
    const { page, limit, skip } = buildPaginationOptions(query);
    const filter: FilterQuery<QuestionBankQuestion> = {
      courseId: course._id,
      isArchived: archived,
      ...(query.type ? { type: query.type } : {}),
      ...(query.createdBy ? { createdBy: query.createdBy } : {}),
      ...(ownArchiveOnly ? { $and: [{ createdBy: user._id }] } : {}),
      ...(query.search?.trim()
        ? { text: { $regex: normalizeSearchTerm(query.search), $options: 'i' } }
        : {}),
    };
    const direction = query.sort === 'oldest' ? 1 : -1;
    const [items, total] = await Promise.all([
      this.bank
        .find(filter)
        .sort({ createdAt: direction, _id: direction })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.bank.countDocuments(filter),
    ]);
    const creatorIds = [
      ...new Set(items.map((item) => String(item.createdBy))),
    ].filter((id) => Types.ObjectId.isValid(id));
    const creators = creatorIds.length
      ? await this.users
          .find({ _id: { $in: creatorIds } })
          .select('name nameAr titlePrefix staffType role')
          .lean()
      : [];
    const creatorById = new Map(
      creators.map((creator) => [String(creator._id), creator]),
    );
    return createPaginatedResult(
      items.map(({ contentHash: _hash, ...item }) => {
        const creator = creatorById.get(String(item.createdBy));
        return {
          ...item,
          ...(creator
            ? {
                creatorNameAr: formatStaffDisplayName(creator, 'ar'),
                creatorNameEn: formatStaffDisplayName(creator, 'en'),
              }
            : {}),
          canEdit: canManageCourseContent(
            course,
            user,
            item.createdBy,
            PERMISSIONS.QUIZZES_WRITE,
          ),
        };
      }),
      total,
      page,
      limit,
    );
  }

  async create(
    courseId: string,
    user: AuthenticatedUser,
    question: SaveBankQuestionDto,
  ) {
    const course = await this.authorize(courseId, user, true);
    this.validate(question);
    const images = questionImageIds(question);
    if (images.length) await this.images.retain(courseId, images);
    return this.upsert(course._id, user._id, question);
  }

  private async upsert(
    courseId: Types.ObjectId,
    actorId: string,
    question: SaveBankQuestionDto,
  ) {
    const contentHash = questionContentHash(question);
    const filter = { courseId, contentHash };
    try {
      const result = await this.bank.findOneAndUpdate(
        filter,
        {
          $setOnInsert: this.insertFields(actorId, question),
        },
        {
          upsert: true,
          new: true,
          includeResultMetadata: true,
          timestamps: false,
        },
      );
      if (!result.value)
        throw new Error('Question bank upsert returned no question');
      return {
        question: result.value.toObject(),
        duplicate: Boolean(result.lastErrorObject?.updatedExisting),
      };
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      const existing = await this.bank.findOne(filter).lean();
      if (!existing) throw error;
      return { question: existing, duplicate: true };
    }
  }

  private async editable(
    courseId: string,
    id: string,
    user: AuthenticatedUser,
    archived?: boolean,
  ) {
    const course = await this.authorize(courseId, user, true);
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid question ID');
    const filter = {
      courseId: course._id,
      _id: id,
      ...(archived === undefined ? {} : { isArchived: archived }),
    };
    const question = await this.bank.findOne(filter).lean();
    if (!question) throw new NotFoundException('Question not found');
    if (
      !canManageCourseContent(
        course,
        user,
        question.createdBy,
        PERMISSIONS.QUIZZES_WRITE,
      )
    ) {
      throw new ForbiddenException(
        'Question is outside your editing permissions',
      );
    }
    return filter;
  }

  async update(
    courseId: string,
    id: string,
    user: AuthenticatedUser,
    question: SaveBankQuestionDto,
  ) {
    const filter = await this.editable(courseId, id, user, false);
    this.validate(question);
    const images = questionImageIds(question);
    if (images.length) await this.images.retain(courseId, images);
    const {
      type,
      text,
      options,
      correctOptionIndex,
      points,
      explanation,
      imageId,
      optionImages,
    } = question;
    try {
      const updated = await this.bank
        .findOneAndUpdate(
          filter,
          {
            $set: {
              type,
              text: text.trim(),
              options: options.map((option) => option.trim()),
              correctOptionIndex,
              points,
              explanation: explanation?.trim() ?? '',
              contentHash: questionContentHash(question),
              updatedBy: user._id,
              ...(imageId ? { imageId } : {}),
              optionImages: optionImages ?? [],
            },
            ...(!imageId ? { $unset: { imageId: 1 } } : {}),
          },
          { new: true, runValidators: true },
        )
        .lean();
      if (!updated) throw new NotFoundException('Question not found');
      return updated;
    } catch (error) {
      if (isDuplicate(error))
        throw new ConflictException(
          'This question already exists in the course bank',
        );
      throw error;
    }
  }

  async archive(courseId: string, id: string, user: AuthenticatedUser) {
    const filter = await this.editable(courseId, id, user, false);
    const result = await this.bank.updateOne(filter, {
      $set: { isArchived: true, updatedBy: user._id },
    });
    if (!result.matchedCount) throw new NotFoundException('Question not found');
    return { archived: true };
  }

  async restore(courseId: string, id: string, user: AuthenticatedUser) {
    const filter = await this.editable(courseId, id, user);
    await this.bank.updateOne(
      { ...filter, isArchived: true },
      {
        $set: { isArchived: false, updatedBy: user._id },
      },
    );
    return { archived: false };
  }

  async previewImport(
    courseId: string,
    user: AuthenticatedUser,
    file: Buffer,
    filename: string,
  ) {
    const course = await this.authorize(courseId, user, true);
    const parsed = await this.excel.parseQuestionsFile(file, filename, true);
    const hashes = parsed.rows.map(({ question }) =>
      questionContentHash(question),
    );
    const existing = await this.bank
      .find({
        courseId: course._id,
        contentHash: { $in: hashes },
      })
      .select('contentHash')
      .lean();
    const seen = new Set(existing.map(({ contentHash }) => contentHash));
    const rows = parsed.rows.map((row, index) => {
      if (row.images?.length) return { ...row, duplicate: false };
      const duplicate = seen.has(hashes[index]);
      seen.add(hashes[index]);
      return { ...row, duplicate };
    });
    return {
      ...parsed,
      rows,
      duplicates: rows.filter((row) => row.duplicate).length,
    };
  }

  async commitImport(
    courseId: string,
    user: AuthenticatedUser,
    questions: QuizQuestion[],
  ) {
    const course = await this.authorize(courseId, user, true);
    for (const question of questions) {
      this.validate(question);
    }
    const results: Array<{
      id: string;
      bankQuestionId?: string;
      duplicate?: boolean;
      error?: string;
    }> = [];
    for (const question of questions) {
      try {
        const images = questionImageIds(question);
        if (images.length) await this.images.retain(String(course._id), images);
        const result = await this.upsert(course._id, user._id, {
          ...question,
          source: 'excel',
        });
        results.push({
          id: question.id,
          bankQuestionId: String(result.question._id),
          duplicate: result.duplicate,
        });
      } catch {
        results.push({
          id: question.id,
          error: 'Question could not be saved. Retry the import.',
        });
      }
    }
    return { results };
  }

  async snapshot(
    courseId: Types.ObjectId,
    actor: AuthenticatedUser,
    questions: QuizQuestion[],
    session: ClientSession,
  ) {
    const imageError = questions.map(questionImagePlacementError).find(Boolean);
    if (imageError) throw new BadRequestException(imageError);
    await this.images.retain(
      String(courseId),
      questions.flatMap(questionImageIds),
      session,
    );
    const refs = questions.flatMap((q) =>
      q.bankQuestionId ? [q.bankQuestionId] : [],
    );
    const existing = refs.length
      ? await this.bank
          .find({ courseId, _id: { $in: refs } })
          .select('_id contentHash')
          .session(session)
          .lean()
      : [];
    const hashes = new Map(
      existing.map((row) => [String(row._id), row.contentHash]),
    );
    if (refs.some((id) => !hashes.has(id))) {
      throw new BadRequestException(
        'Question bank references must belong to the quiz course',
      );
    }
    const pending = questions.flatMap((question) => {
      if (questionValidationError(question)) return [];
      const hash = questionContentHash(question);
      return question.bankQuestionId &&
        hashes.get(question.bankQuestionId) === hash
        ? []
        : [{ hash, question }];
    });
    if (!pending.length) return questions;
    const unique = new Map(
      pending.map(({ hash, question }) => [hash, question]),
    );
    await this.bank.bulkWrite(
      [...unique].map(([contentHash, question]) => ({
        updateOne: {
          filter: { courseId, contentHash },
          update: { $setOnInsert: this.insertFields(actor._id, question) },
          upsert: true,
          timestamps: false,
        },
      })),
      { session },
    );
    const saved = await this.bank
      .find({ courseId, contentHash: { $in: [...unique.keys()] } })
      .select('_id contentHash')
      .session(session)
      .lean();
    const idByHash = new Map(
      saved.map((row) => [row.contentHash, String(row._id)]),
    );
    const hashById = new Map(
      pending.map(({ hash, question }) => [question.id, hash]),
    );
    return questions.map((question) => {
      const hash = hashById.get(question.id);
      return hash
        ? { ...question, bankQuestionId: idByHash.get(hash) }
        : question;
    });
  }
}
