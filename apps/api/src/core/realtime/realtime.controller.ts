import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Response } from 'express';
import { PERMISSIONS } from '@student-portal/shared';
import { Counter, Gauge } from 'prom-client';
import { AttendanceSessionAccessGuard } from '../../modules/attendance/guards/attendance-session-access.guard';
import {
  JwtStrategy,
  type JwtPayload,
} from '../../modules/auth/strategies/jwt.strategy';
import type {
  AuthenticatedRequest,
  AuthenticatedUser,
} from '../../modules/auth/types/authenticated-request';
import { ControlSheetsService } from '../../modules/control/services/control-sheets.service';
import { QuizzesService } from '../../modules/quizzes/quizzes.service';
import { MetricsService } from '../metrics/metrics.service';
import { invalidateRequestRead } from '../metrics/request-query-context';
import { RealtimeBus, type RealtimeTopic } from './realtime-bus.service';

const scopePattern =
  /^(presence|student-quizzes|(attendance|quiz|control-sheet):[a-f\d]{24})$/;

@Controller('realtime')
export class RealtimeController {
  private readonly connections: Gauge;
  private readonly delivered: Counter;

  constructor(
    private readonly bus: RealtimeBus,
    private readonly jwt: JwtService,
    private readonly auth: JwtStrategy,
    private readonly attendance: AttendanceSessionAccessGuard,
    private readonly quizzes: QuizzesService,
    private readonly controlSheets: ControlSheetsService,
    metrics: MetricsService,
  ) {
    const registry = metrics.getRegistry();
    this.connections = new Gauge({
      name: 'portal_realtime_connections',
      help: 'Open portal event streams',
      registers: [registry],
    });
    this.delivered = new Counter({
      name: 'portal_realtime_events_total',
      help: 'Portal stream events sent',
      labelNames: ['event'],
      registers: [registry],
    });
  }

  @Get('events')
  async stream(
    @Query('scopes') raw: string,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
  ) {
    if (typeof raw !== 'string' || raw.length > 480)
      throw new BadRequestException('Invalid realtime scopes');
    const scopes = [...new Set(raw.split(','))];
    if (
      scopes.length > 12 ||
      scopes.some((scope) => !scopePattern.test(scope))
    ) {
      throw new BadRequestException('Invalid realtime scopes');
    }

    let topics = await this.authorize(scopes, req.user!);
    if (res.destroyed) return;
    res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'private, no-cache, no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    this.connections.inc();

    const send = (type: 'ready' | 'change' | 'keepalive', data: object) => {
      if (res.destroyed || res.writableEnded) return;
      if (!res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`))
        res.end();
      this.delivered.inc({ event: type });
    };
    const pending = new Set<string>();
    let flush: ReturnType<typeof setTimeout> | undefined;
    let renewing = false;
    const subscription = this.bus.listen().subscribe((topic) => {
      const changed = topic === 'resync' ? scopes : [topics.get(topic)];
      for (const scope of changed) if (scope) pending.add(scope);
      if (pending.size && !flush) {
        flush = setTimeout(() => {
          flush = undefined;
          if (renewing) return;
          send('change', { scopes: [...pending] });
          pending.clear();
        }, 750);
      }
    });
    const keepalive = setInterval(() => {
      if (renewing) return;
      renewing = true;
      void (async () => {
        // The HTTP request can outlive its initial authentication context.
        invalidateRequestRead(`auth-user:${req.user!._id}`);
        const payload = this.jwt.verify<JwtPayload>(req.cookies.access_token, {
          algorithms: ['HS256'],
        });
        const user = await this.auth.validate(req, payload);
        if (user.mustChangePassword)
          throw new ForbiddenException('Password change required');
        topics = await this.authorize(scopes, user);
        send('keepalive', {});
        if (pending.size) {
          send('change', { scopes: [...pending] });
          pending.clear();
        }
      })()
        .catch(() => res.end())
        .finally(() => {
          renewing = false;
        });
    }, 25_000);
    res.once('close', () => {
      subscription.unsubscribe();
      clearInterval(keepalive);
      clearTimeout(flush);
      this.connections.dec();
    });
    send('ready', {});
  }

  private async authorize(scopes: string[], user: AuthenticatedUser) {
    const results = await Promise.all(
      scopes.map(async (scope): Promise<[RealtimeTopic, string][]> => {
        if (scope === 'presence' && user.role === 'admin')
          return [['presence', scope]];
        if (scope === 'student-quizzes' && user.role === 'student') {
          const ids = await this.quizzes.getRealtimeCourseIds(user._id);
          return [
            [`student-quiz:${user._id}`, scope],
            ...ids.map((id): [RealtimeTopic, string] => [
              `course-quizzes:${id}`,
              scope,
            ]),
          ];
        }
        const [type, id] = scope.split(':');
        if (type === 'control-sheet') {
          await this.controlSheets.getSheetStatus(user, id);
          return [[`control-sheet:${id}`, scope]];
        }
        if (
          type === 'attendance' &&
          (await this.attendance.canSeeSession(id, user))
        ) {
          return [[`attendance:${id}`, scope]];
        }
        if (
          type === 'quiz' &&
          (user.role === 'admin' ||
            (user.role === 'staff' &&
              user.permissions?.includes(PERMISSIONS.QUIZZES_SUBMISSIONS_READ)))
        ) {
          await this.quizzes.assertSubmissionAccess(id, user);
          return [[`quiz:${id}`, scope]];
        }
        throw new ForbiddenException('Realtime scope is not accessible');
      }),
    );
    return new Map(results.flat());
  }
}
