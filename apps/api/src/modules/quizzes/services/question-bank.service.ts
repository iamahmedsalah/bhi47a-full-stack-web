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
  SelectBankQuestionsDto,
} from '../dto/question-bank.dto';
import {
  normalizeQuestionText,
  questionContentHash,
  questionImageIds,
  questionImagePlacementError,
  questionValidationError,
} from '../quiz-question.policy';
import { QuestionBankQuestion } from '../schemas/question-bank.schema';
import { Quiz, type QuizQuestion } from '../schemas/quiz.schema';
import { QuizQuestionExcelService } from './quiz-question-excel.service';
import { quizImageDigest, QuizImageService } from './quiz-image.service';

const ARCHIVE_RETENTION_MS = 45 * 86_400_000;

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
    @InjectModel(Quiz.name) private readonly quizzes: Model<Quiz>,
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

  private async imageContent(
    courseId: Types.ObjectId,
    questions: Array<SaveBankQuestionDto | QuizQuestion>,
    fingerprints = new Map<string, string>(),
  ) {
    const pictured = questions.filter(
      (question) => questionImageIds(question).length,
    );
    const matches = new Map<
      string,
      QuestionBankQuestion & { _id: Types.ObjectId }
    >();
    if (!pictured.length) return { fingerprints, matches };
    const stems = new Set(
      pictured.map((question) => normalizeQuestionText(question.text)),
    );
    const candidates = (
      await this.bank
        .find({
          courseId,
          $or: [
            { imageId: { $type: 'string' } },
            { 'optionImages.0': { $exists: true } },
          ],
        })
        .sort({ isArchived: 1, createdAt: 1, _id: 1 })
        .lean()
    ).filter((question) => stems.has(normalizeQuestionText(question.text)));
    const ids = [...pictured, ...candidates]
      .flatMap(questionImageIds)
      .filter((id) => !fingerprints.has(id) && Types.ObjectId.isValid(id));
    for (const [id, digest] of await this.images.fingerprints(
      String(courseId),
      ids,
    )) {
      fingerprints.set(id, digest);
    }
    const requestedHashes = new Set(
      pictured.map((question) => questionContentHash(question, fingerprints)),
    );
    for (const question of candidates) {
      const hash = questionContentHash(question, fingerprints);
      if (requestedHashes.has(hash) && !matches.has(hash))
        matches.set(hash, question);
    }
    return { fingerprints, matches };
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

  private async listFilter(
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
    const author = query.mine ? user._id : query.createdBy;
    const filter: FilterQuery<QuestionBankQuestion> = {
      courseId: course._id,
      isArchived: archived,
      ...(query.type ? { type: query.type } : {}),
      ...(author ? { createdBy: new Types.ObjectId(author) } : {}),
      ...(ownArchiveOnly
        ? { $and: [{ createdBy: new Types.ObjectId(user._id) }] }
        : {}),
      ...(query.search?.trim()
        ? { text: { $regex: normalizeSearchTerm(query.search), $options: 'i' } }
        : {}),
    };
    return { course, filter };
  }

  async selectAll(
    courseId: string,
    user: AuthenticatedUser,
    query: SelectBankQuestionsDto,
  ) {
    const { filter } = await this.listFilter(courseId, user, {
      ...query,
      status: 'active',
    });
    if (query.excludeIds?.length) {
      filter._id = {
        $nin: query.excludeIds.map((id) => new Types.ObjectId(id)),
      };
    }
    const direction = query.sort === 'oldest' ? 1 : -1;
    const total = await this.bank.countDocuments(filter);
    if (total > query.capacity)
      return { total, items: [], exceedsCapacity: true };
    const items = await this.bank
      .find(filter)
      .sort({ createdAt: direction, _id: direction })
      .limit(query.capacity + 1)
      .select('-contentHash')
      .lean();
    if (items.length > query.capacity)
      return { total: items.length, items: [], exceedsCapacity: true };
    return { total: items.length, items, exceedsCapacity: false };
  }

  async list(
    courseId: string,
    user: AuthenticatedUser,
    query: QueryQuestionBankDto,
  ) {
    const { course, filter } = await this.listFilter(courseId, user, query);
    const { page, limit, skip } = buildPaginationOptions(query);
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
    identity?: Awaited<ReturnType<QuestionBankService['imageContent']>>,
  ) {
    const { fingerprints, matches } =
      identity ?? (await this.imageContent(courseId, [question]));
    const contentHash = questionContentHash(question, fingerprints);
    const historical = matches.get(contentHash);
    if (historical) {
      const current = await this.bank
        .findOne({
          _id: historical._id,
          courseId,
          contentHash: historical.contentHash,
        })
        .lean();
      if (current) return { question: current, duplicate: true };
    }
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
    const { fingerprints, matches } = await this.imageContent(
      new Types.ObjectId(courseId),
      [question],
    );
    const contentHash = questionContentHash(question, fingerprints);
    const duplicate = matches.get(contentHash);
    if (duplicate && String(duplicate._id) !== id)
      throw new ConflictException(
        'This question already exists in the course bank',
      );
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
              contentHash,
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
    const archivedAt = new Date();
    const result = await this.bank.updateOne(filter, {
      $set: {
        isArchived: true,
        archivedAt,
        purgeAt: new Date(archivedAt.getTime() + ARCHIVE_RETENTION_MS),
        updatedBy: user._id,
      },
    });
    if (!result.matchedCount) throw new NotFoundException('Question not found');
    return { archived: true };
  }

  async restore(courseId: string, id: string, user: AuthenticatedUser) {
    const filter = await this.editable(courseId, id, user);
    const result = await this.bank.updateOne(
      { ...filter, isArchived: true },
      {
        $set: { isArchived: false, updatedBy: user._id },
        $unset: { archivedAt: 1, purgeAt: 1 },
      },
    );
    if (!result.matchedCount)
      throw new ConflictException('The archive changed. Reload and try again.');
    return { archived: false };
  }

  async remove(courseId: string, id: string, user: AuthenticatedUser) {
    if (user.role !== 'admin')
      throw new ForbiddenException(
        'Only administrators can permanently delete a bank question',
      );
    const filter = await this.editable(courseId, id, user);
    if (!(await this.purge(courseId, id, filter)))
      throw new ConflictException(
        'The bank question changed. Reload and try again.',
      );
    return { deleted: true };
  }

  async purgeArchived(now = new Date()) {
    await this.bank.updateMany(
      { isArchived: true, purgeAt: null },
      {
        $set: {
          archivedAt: now,
          purgeAt: new Date(now.getTime() + ARCHIVE_RETENTION_MS),
        },
      },
      { timestamps: false },
    );
    const expired = { isArchived: true, purgeAt: { $lte: now } };
    const rows = await this.bank
      .find(expired)
      .sort({ purgeAt: 1 })
      .limit(50)
      .select('_id courseId')
      .lean();
    for (const row of rows)
      await this.purge(String(row.courseId), String(row._id), expired);
  }

  private async purge(
    courseId: string,
    id: string,
    condition: FilterQuery<QuestionBankQuestion>,
  ) {
    return this.bank.db.transaction(async (session) => {
      const removed = await this.bank.deleteOne(
        {
          ...condition,
          _id: new Types.ObjectId(id),
          courseId: new Types.ObjectId(courseId),
        },
        { session },
      );
      if (!removed.deletedCount) return false;
      await this.quizzes.updateMany(
        {
          courseId,
          isPublished: { $ne: true },
          publishedAt: null,
          'questions.bankQuestionId': id,
        },
        {
          $unset: { 'questions.$[question].bankQuestionId': 1 },
          $inc: { revision: 1 },
        },
        { arrayFilters: [{ 'question.bankQuestionId': id }], session },
      );
      return true;
    });
  }

  async previewImport(
    courseId: string,
    user: AuthenticatedUser,
    file: Buffer,
    filename: string,
  ) {
    const course = await this.authorize(courseId, user, true);
    const parsed = await this.excel.parseQuestionsFile(file, filename, true);
    const fingerprints = new Map<string, string>();
    const questions = parsed.rows.map(({ question, images }) => {
      const copy = {
        ...question,
        optionImages: [...(question.optionImages ?? [])],
      };
      for (const image of images ?? []) {
        const id = `preview-image-${fingerprints.size}`;
        fingerprints.set(
          id,
          quizImageDigest(Buffer.from(image.base64, 'base64')),
        );
        if (image.optionIndex === undefined) copy.imageId = id;
        else
          copy.optionImages.push({
            imageId: id,
            optionIndex: image.optionIndex,
          });
      }
      return copy;
    });
    const identity = await this.imageContent(
      course._id,
      questions,
      fingerprints,
    );
    const hashes = questions.map((question) =>
      questionContentHash(question, fingerprints),
    );
    const existing = await this.bank
      .find({
        courseId: course._id,
        contentHash: { $in: hashes },
      })
      .select('contentHash isArchived')
      .lean();
    const bankMatches = new Map([
      ...existing.map(
        (question) => [question.contentHash, question.isArchived] as const,
      ),
      ...[...identity.matches].map(
        ([hash, question]) => [hash, question.isArchived] as const,
      ),
    ]);
    const seen = new Set<string>();
    const rows = parsed.rows.map((row, index) => {
      const hash = hashes[index];
      const duplicateInFile = seen.has(hash);
      const inBank = bankMatches.has(hash);
      seen.add(hash);
      return {
        ...row,
        duplicate: duplicateInFile || inBank,
        duplicateInFile,
        inBank,
        archived: bankMatches.get(hash) === true,
      };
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
    const identity = await this.imageContent(course._id, questions);
    const results: Array<{
      id: string;
      bankQuestionId?: string;
      duplicate?: boolean;
      archived?: boolean;
      error?: string;
    }> = [];
    for (const question of questions) {
      try {
        this.validate(question);
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        results.push({ id: question.id, error: error.message });
        continue;
      }
      try {
        const images = questionImageIds(question);
        if (images.length) await this.images.retain(String(course._id), images);
        const result = await this.upsert(
          course._id,
          user._id,
          {
            ...question,
            source: 'excel',
          },
          identity,
        );
        results.push({
          id: question.id,
          bankQuestionId: String(result.question._id),
          duplicate: result.duplicate,
          archived: result.question.isArchived,
        });
      } catch (error) {
        results.push({
          id: question.id,
          error:
            error instanceof BadRequestException
              ? error.message
              : 'Question could not be saved. Retry the import.',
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
    const { fingerprints, matches } = await this.imageContent(
      courseId,
      questions,
    );
    await this.images.retain(
      String(courseId),
      questions.flatMap(questionImageIds),
      session,
    );
    const refs = [
      ...new Set(
        questions.flatMap((q) => (q.bankQuestionId ? [q.bankQuestionId] : [])),
      ),
    ];
    const referencedIds = [
      ...new Set([
        ...refs,
        ...[...matches.values()].map(({ _id }) => String(_id)),
      ]),
    ];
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
    if (referencedIds.length) {
      const locked = await this.bank.updateMany(
        { courseId, _id: { $in: referencedIds } },
        { $inc: { referenceVersion: 1 } },
        { session, timestamps: false },
      );
      if (locked.matchedCount !== referencedIds.length) {
        throw new ConflictException(
          'A bank question changed. Reload and try again.',
        );
      }
    }
    const pending = questions.flatMap((question) => {
      if (questionValidationError(question)) return [];
      const hash = questionContentHash(question, fingerprints);
      return question.bankQuestionId &&
        hashes.get(question.bankQuestionId) === hash
        ? []
        : [{ hash, question }];
    });
    if (!pending.length) return questions;
    const unique = new Map(
      pending
        .filter(({ hash }) => !matches.has(hash))
        .map(({ hash, question }) => [hash, question]),
    );
    if (unique.size)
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
    const idByHash = new Map([
      ...saved.map((row) => [row.contentHash, String(row._id)] as const),
      ...[...matches].map(([hash, row]) => [hash, String(row._id)] as const),
    ]);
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
