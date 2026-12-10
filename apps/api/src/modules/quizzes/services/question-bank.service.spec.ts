import { describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import type { ClientSession, Model } from 'mongoose';
import { PERMISSIONS } from '@student-portal/shared';
import type { AuthenticatedUser } from '../../auth/types/authenticated-request';
import type { Course } from '../../courses/schemas/course.schema';
import type { User } from '../../users/schemas/user.schema';
import type { QuestionBankQuestion } from '../schemas/question-bank.schema';
import { QuestionBankService } from './question-bank.service';
import type { QuizImageService } from './quiz-image.service';
import type { QuizQuestionExcelService } from './quiz-question-excel.service';

const courseId = new Types.ObjectId();
const creatorId = new Types.ObjectId();
const supervisorId = new Types.ObjectId();
const assistantId = new Types.ObjectId();
const actor = {
  _id: String(creatorId),
  role: 'admin',
  permissions: [PERMISSIONS.QUIZZES_READ, PERMISSIONS.QUIZZES_WRITE],
} as AuthenticatedUser;

const question = {
  id: 'local-id',
  type: 'mcq' as const,
  text: 'Select the first option',
  options: ['1', '2', '3', '4'],
  correctOptionIndex: 0,
  points: 0.25,
};

function setup(listed = false) {
  const savedId = new Types.ObjectId();
  const doc = { _id: savedId, ...question };
  const find = jest.fn(() => ({
    sort: () => ({
      skip: () => ({
        limit: () => ({
          lean: () =>
            Promise.resolve(
              listed ? [{ ...doc, createdBy: creatorId, source: 'excel' }] : [],
            ),
        }),
      }),
    }),
    select: () => ({ session: () => ({ lean: () => Promise.resolve([]) }) }),
  }));
  const findOneAndUpdate = jest.fn().mockImplementation(() =>
    Promise.resolve({
      value: { toObject: () => doc },
      lastErrorObject: { updatedExisting: true },
    }),
  );
  const bank = {
    find,
    findOne: jest.fn(() => ({
      lean: () => Promise.resolve({ ...doc, createdBy: creatorId }),
    })),
    findOneAndUpdate,
    countDocuments: () => Promise.resolve(0),
    updateOne: jest.fn(() => Promise.resolve({ matchedCount: 1 })),
  };
  const courses = {
    findById: () => ({
      select: () => ({
        lean: () =>
          Promise.resolve({
            _id: courseId,
            code: 'V201',
            doctorIds: [creatorId, supervisorId],
            contentSupervisorId: supervisorId,
            teachingAssistantIds: [assistantId],
          }),
      }),
    }),
  };
  const retain = jest
    .fn<QuizImageService['retain']>()
    .mockResolvedValue(undefined);
  const service = new QuestionBankService(
    bank as unknown as Model<QuestionBankQuestion>,
    courses as unknown as Model<Course>,
    {} as QuizQuestionExcelService,
    { retain } as unknown as QuizImageService,
    {
      find: () => ({
        select: () => ({
          lean: () =>
            Promise.resolve([
              {
                _id: creatorId,
                role: 'staff',
                name: 'Original author',
                nameAr: 'صاحب السؤال',
              },
            ]),
        }),
      }),
    } as unknown as Model<User>,
  );
  return {
    service,
    find,
    findOneAndUpdate,
    retain,
    savedId,
    updateOne: bank.updateOne,
  };
}

describe('course question bank', () => {
  it('limits every page to its course and rejects unassigned staff or student access', async () => {
    const { service, find } = setup();
    const result = await service.list(String(courseId), actor, {
      page: 2,
      limit: 10,
      type: 'mcq',
      search: 'hello?',
    });
    expect(result).toMatchObject({ page: 2, limit: 10, total: 0 });
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        courseId,
        type: 'mcq',
        isArchived: false,
        text: { $regex: 'hello\\?', $options: 'i' },
      }),
    );
    await expect(
      service.list(String(courseId), { ...actor, role: 'student' }, {}),
    ).rejects.toThrow('outside');
    await expect(
      service.create(
        String(courseId),
        { ...actor, role: 'staff', _id: String(new Types.ObjectId()) },
        question,
      ),
    ).rejects.toThrow('outside');
    expect(find).toHaveBeenCalledTimes(1);
  });

  it('reuses duplicate identities without overwriting the persisted question', async () => {
    const { service, findOneAndUpdate, savedId } = setup();
    const input = { ...question, points: 0.5, source: 'excel' as const };
    const result = await service.create(String(courseId), actor, input);
    expect(result).toMatchObject({
      duplicate: true,
      question: { _id: savedId, points: 0.25 },
    });
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { courseId, contentHash: expect.any(String) },
      {
        $setOnInsert: expect.objectContaining({ points: 0.5, source: 'excel' }),
      },
      expect.objectContaining({ upsert: true }),
    );
  });

  it('rejects snapshots that reference another course bank even if the supplied content is valid', async () => {
    const { service, findOneAndUpdate } = setup();
    await expect(
      service.snapshot(
        courseId,
        actor,
        [{ ...question, bankQuestionId: String(new Types.ObjectId()) }],
        {} as ClientSession,
      ),
    ).rejects.toThrow('must belong to the quiz course');
    expect(findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('retains images for imported answers and never saves a failed course image reference', async () => {
    const { service, retain, findOneAndUpdate } = setup();
    const imageId = String(new Types.ObjectId());
    const input = {
      ...question,
      options: ['First', 'Second'],
      optionImages: [{ optionIndex: 1, imageId }],
    };
    expect(
      (await service.commitImport(String(courseId), actor, [input])).results[0],
    ).toHaveProperty('bankQuestionId');
    expect(retain).toHaveBeenCalledWith(String(courseId), [imageId]);
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ courseId }),
      {
        $setOnInsert: expect.objectContaining({
          optionImages: input.optionImages,
        }),
      },
      expect.any(Object),
    );
    retain.mockRejectedValueOnce(new Error('Another course'));
    expect(
      (await service.commitImport(String(courseId), actor, [input])).results[0],
    ).toHaveProperty('error');
    expect(findOneAndUpdate).toHaveBeenCalledTimes(1);
  });

  it('archives a bank entry through a course-scoped soft update', async () => {
    const { service, updateOne, savedId } = setup();
    await expect(
      service.archive(String(courseId), String(savedId), actor),
    ).resolves.toEqual({ archived: true });
    expect(updateOne).toHaveBeenCalledWith(
      { _id: String(savedId), courseId, isArchived: false },
      { $set: { isArchived: true, updatedBy: actor._id } },
    );
  });

  it('labels the original Excel author and limits archive access and restoration to authorized staff', async () => {
    const { service, find, updateOne, savedId } = setup(true);
    const owner = {
      ...actor,
      role: 'staff',
      staffType: 'doctor',
    } as AuthenticatedUser;
    const supervisor = { ...owner, _id: String(supervisorId) };
    const assistant = {
      ...owner,
      _id: String(assistantId),
      staffType: 'teaching_assistant',
    } as AuthenticatedUser;
    await expect(
      service.list(String(courseId), supervisor, { status: 'archived' }),
    ).resolves.toMatchObject({
      items: [
        {
          creatorNameEn: 'Original author',
          creatorNameAr: 'صاحب السؤال',
          source: 'excel',
          canEdit: true,
        },
      ],
    });
    expect(find).toHaveBeenLastCalledWith({ courseId, isArchived: true });
    await service.list(String(courseId), assistant, {
      status: 'archived',
      createdBy: String(creatorId),
    });
    expect(find).toHaveBeenLastCalledWith({
      courseId,
      isArchived: true,
      createdBy: String(creatorId),
      $and: [{ createdBy: assistant._id }],
    });
    await expect(
      service.restore(String(courseId), String(savedId), assistant),
    ).rejects.toThrow('outside');
    for (const user of [owner, supervisor, actor]) {
      await expect(
        service.restore(String(courseId), String(savedId), user),
      ).resolves.toEqual({ archived: false });
      expect(updateOne).toHaveBeenLastCalledWith(
        { _id: String(savedId), courseId, isArchived: true },
        { $set: { isArchived: false, updatedBy: user._id } },
      );
    }
  });
});
