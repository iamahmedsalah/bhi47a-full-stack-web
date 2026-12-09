import { describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import type { ClientSession, Model } from 'mongoose';
import { PERMISSIONS } from '@student-portal/shared';
import type { AuthenticatedUser } from '../../auth/types/authenticated-request';
import type { Course } from '../../courses/schemas/course.schema';
import type { QuestionBankQuestion } from '../schemas/question-bank.schema';
import { QuestionBankService } from './question-bank.service';
import type { QuizImageService } from './quiz-image.service';
import type { QuizQuestionExcelService } from './quiz-question-excel.service';

const courseId = new Types.ObjectId();
const creatorId = new Types.ObjectId();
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

function setup() {
  const savedId = new Types.ObjectId();
  const doc = { _id: savedId, ...question };
  const find = jest.fn(() => ({
    sort: () => ({
      skip: () => ({ limit: () => ({ lean: () => Promise.resolve([]) }) }),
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
    findOneAndUpdate,
    countDocuments: () => Promise.resolve(0),
  };
  const courses = {
    findById: () => ({
      lean: () => Promise.resolve({ _id: courseId, code: 'V201' }),
    }),
  };
  const service = new QuestionBankService(
    bank as unknown as Model<QuestionBankQuestion>,
    courses as unknown as Model<Course>,
    {} as QuizQuestionExcelService,
    { retain: () => Promise.resolve() } as unknown as QuizImageService,
  );
  return { service, find, findOneAndUpdate, savedId };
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
      service.create(String(courseId), { ...actor, role: 'staff' }, question),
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
});
