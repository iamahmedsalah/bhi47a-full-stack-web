import { Module, MiddlewareConsumer, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './config/env.validation';
import { CacheModule } from './core/cache/cache.module';
import { QueueModule } from './core/queues/queue.module';
import { MetricsModule } from './core/metrics/metrics.module';
import { CorrelationIdMiddleware } from './common/middleware/correlation-id.middleware';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { StudentsModule } from './modules/students/students.module';
import { CoursesModule } from './modules/courses/courses.module';
import { DatabaseModule } from './database/database.module';
import { AppLoggerModule } from './core/logger/logger.module';
import { RateLimiterModule } from './common/rate-limit/rate-limit.module';
import { GradesModule } from './modules/grades/grades.module';
import { ControlModule } from './modules/control/control.module';
import { AcademicEmailsModule } from './modules/academic-emails/academic-emails.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { UploadsModule } from './modules/uploads/uploads.module';
import { ExamSchedulesModule } from './modules/exam-schedules/exam-schedules.module';
import { ComplaintsModule } from './modules/complaints/complaints.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { EmailsModule } from './modules/emails/emails.module';
import { FaqsModule } from './modules/faqs/faqs.module';
import { RegistrationsModule } from './modules/registrations/registrations.module';
import { AcademicAdvisingModule } from './modules/academic-advising/academic-advising.module';
import { AiModule } from './modules/ai/ai.module';
import { StaffManagementModule } from './modules/staff-management/staff-management.module';
import { QuizzesModule } from './modules/quizzes/quizzes.module';
import { RealtimeBusModule } from './core/realtime/realtime-bus.module';
import { RealtimeModule } from './core/realtime/realtime.module';
import { CourseSchedulesModule } from './modules/course-schedules/course-schedules.module';
import { HealthController } from './health.controller';
import { AdmissionsModule } from './modules/admissions/admissions.module';
import { StudentCodesModule } from './modules/student-codes/student-codes.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      validate: validateEnv,
    }),
    MetricsModule,
    CacheModule,
    QueueModule,
    AppLoggerModule,
    DatabaseModule,
    RateLimiterModule,
    AuthModule,
    UsersModule,
    StudentsModule,
    CoursesModule,
    GradesModule,
    ControlModule,
    AcademicEmailsModule,
    AttendanceModule,
    UploadsModule,
    ExamSchedulesModule,
    ComplaintsModule,
    NotificationsModule,
    EmailsModule,
    FaqsModule,
    RegistrationsModule,
    AcademicAdvisingModule,
    AiModule,
    StaffManagementModule,
    QuizzesModule,
    RealtimeBusModule,
    RealtimeModule,
    CourseSchedulesModule,
    AdmissionsModule,
    StudentCodesModule,
    AnalyticsModule,
  ],
  controllers: [HealthController],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(CorrelationIdMiddleware).forRoutes('{*path}');
  }
}
