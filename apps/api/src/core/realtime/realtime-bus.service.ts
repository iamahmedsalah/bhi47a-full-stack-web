import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { Subject } from 'rxjs';

export type RealtimeTopic =
  | 'presence'
  | `${'attendance' | 'quiz' | 'course-quizzes' | 'student-quiz' | 'control-sheet'}:${string}`;

@Injectable()
export class RealtimeBus implements OnModuleDestroy {
  private readonly logger = new Logger(RealtimeBus.name);
  private readonly origin = randomUUID();
  private readonly subject = new Subject<RealtimeTopic | 'resync'>();
  private readonly redisUrl?: string;
  private readonly channel: string;
  private publisher?: Redis;
  private subscriber?: Redis;

  constructor(config: ConfigService) {
    this.redisUrl =
      config.get<string>('REDIS_URL') ||
      config.get<string>('UPSTASH_REDIS_URL') ||
      config.get<string>('BULLMQ_REDIS_URL');
    this.channel = `student-portal:${config.get<string>('NODE_ENV', 'development')}:realtime:v1`;
  }

  listen() {
    if (this.redisUrl && !this.subscriber) {
      const subscriber = this.createClient(this.redisUrl);
      this.subscriber = subscriber;
      subscriber.on('message', (channel, data) => {
        if (channel !== this.channel) return;
        try {
          const event = JSON.parse(data) as {
            origin?: string;
            topic?: RealtimeTopic | 'resync';
          };
          if (
            event.origin !== this.origin &&
            typeof event.topic === 'string' &&
            /^(resync|presence|(attendance|quiz|course-quizzes|student-quiz|control-sheet):[a-f\d]{24})$/.test(
              event.topic,
            )
          ) {
            this.subject.next(event.topic);
          }
        } catch {
          // A malformed message cannot affect an open stream.
        }
      });
      subscriber.on('ready', () => {
        void subscriber
          .subscribe(this.channel)
          .then(() => {
            this.subject.next('resync');
          })
          .catch(() => undefined);
      });
    }
    return this.subject.asObservable();
  }

  publish(topic: RealtimeTopic) {
    this.subject.next(topic);
    if (!this.redisUrl) return;
    if (!this.publisher) {
      this.publisher = this.createClient(this.redisUrl);
      this.publisher.on('ready', () => this.publishToRedis('resync'));
    }
    if (this.publisher.status === 'ready') this.publishToRedis(topic);
  }

  onModuleDestroy() {
    this.publisher?.disconnect();
    this.subscriber?.disconnect();
    this.subject.complete();
  }

  private publishToRedis(topic: RealtimeTopic | 'resync') {
    void this.publisher
      ?.publish(this.channel, JSON.stringify({ origin: this.origin, topic }))
      .catch(() => undefined);
  }

  private createClient(url: string) {
    const client = new Redis(url, {
      connectTimeout: 5_000,
      commandTimeout: 2_000,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      retryStrategy: (attempts) => Math.min(attempts * 500, 5_000),
    });
    client.on('error', () =>
      this.logger.debug('Realtime Redis connection unavailable'),
    );
    return client;
  }
}
