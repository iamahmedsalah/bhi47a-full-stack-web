import { QueueService, QueueUnavailableError } from './queue.service';

describe('BullMQ producer', () => {
  const environment = process.env;

  beforeEach(() => {
    process.env = {
      ...environment,
      NODE_ENV: 'production',
      REDIS_URL: 'redis://127.0.0.1:6379',
      QUEUE_WORKERS_ENABLED: 'false',
    };
  });

  afterEach(() => {
    process.env = environment;
    jest.useRealTimers();
  });

  it('enqueues through BullMQ with API-side workers disabled', async () => {
    const queues = new QueueService();
    const add = jest.fn().mockResolvedValue({ id: 'email-1' });
    jest.spyOn(queues as never, 'getQueue').mockReturnValue({ add } as never);

    await expect(
      queues.add('emails', 'send-email', { emailLogId: '1' }, undefined, {
        jobId: 'email-1',
      }),
    ).resolves.toEqual({ queued: true, jobId: 'email-1' });
    expect(add).toHaveBeenCalledWith(
      'send-email',
      { emailLogId: '1' },
      expect.objectContaining({ jobId: 'email-1', attempts: 3 }),
    );
    expect(queues.eventCounts()).toEqual({ 'emails.queued': 1 });
  });

  it('reports rejected and ambiguous enqueue without running the fallback', async () => {
    const fallback = jest.fn();
    const queues = new QueueService();
    jest.spyOn(queues as never, 'getQueue').mockReturnValue({
      add: jest.fn().mockRejectedValue(new Error('connection closed')),
    } as never);
    await expect(
      queues.add('emails', 'send-email', {}, fallback),
    ).rejects.toMatchObject({ outcome: 'unconfirmed' });
    delete process.env.REDIS_URL;
    delete process.env.BULLMQ_REDIS_URL;
    delete process.env.UPSTASH_REDIS_URL;
    delete process.env.QUEUE_REQUIRED;
    await expect(
      new QueueService().add('emails', 'send-email', {}, fallback),
    ).rejects.toMatchObject({ outcome: 'unavailable' });
    expect(fallback).not.toHaveBeenCalled();
  });

  it('bounds an ambiguous Redis write and preserves the error type', async () => {
    jest.useFakeTimers();
    const queues = new QueueService();
    jest.spyOn(queues as never, 'getQueue').mockReturnValue({
      add: jest.fn(() => new Promise(() => {})),
    } as never);
    const pending = queues.add('notifications', 'send-fcm', {});
    const rejection = expect(pending).rejects.toBeInstanceOf(
      QueueUnavailableError,
    );
    await jest.advanceTimersByTimeAsync(2500);
    await rejection;
  });
});
