import { Module } from '@nestjs/common';
import { AuthModule } from '../../modules/auth/auth.module';
import { AttendanceModule } from '../../modules/attendance/attendance.module';
import { ControlModule } from '../../modules/control/control.module';
import { QuizzesModule } from '../../modules/quizzes/quizzes.module';
import { RealtimeController } from './realtime.controller';

@Module({
  imports: [AuthModule, AttendanceModule, QuizzesModule, ControlModule],
  controllers: [RealtimeController],
})
export class RealtimeModule {}
