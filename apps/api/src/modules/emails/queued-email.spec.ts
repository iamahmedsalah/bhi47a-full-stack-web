import { Types } from 'mongoose';
import type { Job } from 'bullmq';
import { QueueUnavailableError } from '../../core/queues/queue.service';
import { EmailsService } from './emails.service';

describe('Durable email dispatch', () => {
  function setup() {
    type Payload = { emailLogId: string; version: 1 };
    const log = {
      _id: new Types.ObjectId(),
      status: 'pending',
      to: ['student@example.edu'],
      subject: 'Result',
      text: 'Check the portal.',
    };
    const saved = { ...log, dispatchPending: false };
    const save = jest.fn().mockResolvedValue(undefined);
    const model = Object.assign(
      jest.fn(function (this: object, fields: object) {
        Object.assign(this, log, fields, { save });
      }),
      {
        findById: jest.fn().mockReturnValue({
          orFail: () => Promise.resolve(saved),
          select: () => ({ lean: () => Promise.resolve(saved) }),
        }),
        updateOne: jest.fn().mockResolvedValue({ matchedCount: 1 }),
        findByIdAndUpdate: jest.fn(
          (_id, { $set }: { $set: { status: string } }) => {
            saved.status = $set.status;
            return Promise.resolve(saved);
          },
        ),
      },
    );
    const processors: Array<
      (job: Pick<Job<Payload>, 'data'>) => Promise<unknown>
    > = [];
    const add = jest
      .fn()
      .mockRejectedValue(new QueueUnavailableError('unconfirmed'));
    const queues = {
      add,
      registerWorker: jest.fn((_name, processor: (typeof processors)[number]) =>
        processors.push(processor),
      ),
    };
    const service = new EmailsService(model as never, queues as never);
    const send = jest.fn().mockResolvedValue({ data: { id: 'provider-123' } });
    Object.defineProperty(service, 'resend', { value: { emails: { send } } });
    Object.defineProperty(service, 'smtpUser', { value: undefined });
    Object.defineProperty(service, 'smtpPass', { value: undefined });
    return { service, log, save, model, add, queues, processors, send };
  }

  it('persists an intent before an unconfirmed enqueue and returns pending', async () => {
    const { service, log, save, model, add, queues, send } = setup();
    const response = await service.send(log);
    expect(model).toHaveBeenCalledWith(
      expect.objectContaining({ dispatchPending: true }),
    );
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(
      add.mock.invocationCallOrder[0],
    );
    expect(response.status).toBe('pending');
    expect(send).not.toHaveBeenCalled();
    expect(queues.registerWorker).not.toHaveBeenCalled();
  });

  it('uses durable completion to skip a redelivered job after BullMQ cleanup', async () => {
    const { service, log, processors, send } = setup();
    service.registerQueueWorker();
    const emailLogId = String(log._id);
    const job = { data: { emailLogId, version: 1 as const } };
    await processors[0](job);
    await processors[0](job);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.anything(), {
      idempotencyKey: `email-${emailLogId}`,
    });
  });
});
