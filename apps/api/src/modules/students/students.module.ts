import { StudentCodesModule } from '../student-codes/student-codes.module';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  StudentProfile,
  StudentProfileSchema,
} from './schemas/student-profile.schema';
import { StudentsService } from './students.service';
import { StudentsController } from './students.controller';
import { UsersModule } from '../users/users.module';
import { EmailsModule } from '../emails/emails.module';
import {
  CourseRegistration,
  CourseRegistrationSchema,
} from '../registrations/schemas/course-registration.schema';
import {
  RegistrationTerm,
  RegistrationTermSchema,
} from '../registrations/schemas/registration-term.schema';
import {
  AdvisingCase,
  AdvisingCaseSchema,
} from '../academic-advising/schemas/advising-case.schema';
import {
  AcademicEmail,
  AcademicEmailSchema,
} from '../academic-emails/schemas/academic-email.schema';

import {
  StudentAcademicProfile,
  StudentAcademicProfileSchema,
} from '../registrations/schemas/student-academic-profile.schema';
import { StudentQueryService } from './services/student-query.service';
import { StudentsExportController } from './controllers/students-export.controller';
import { StudentsTuitionController } from './controllers/students-tuition.controller';

import { Course, CourseSchema } from '../courses/schemas/course.schema';
import {
  CourseStaffAssignment,
  CourseStaffAssignmentSchema,
} from '../attendance/schemas/course-staff-assignment.schema';
import {
  SystemSettings,
  SystemSettingsSchema,
} from '../complaints/schemas/system-settings.schema';
import {
  TuitionAuditLog,
  TuitionAuditLogSchema,
} from './schemas/tuition-audit-log.schema';

@Module({
  imports: [
    StudentCodesModule,
    MongooseModule.forFeature([
      { name: StudentProfile.name, schema: StudentProfileSchema },
      { name: TuitionAuditLog.name, schema: TuitionAuditLogSchema },
      { name: CourseRegistration.name, schema: CourseRegistrationSchema },
      { name: RegistrationTerm.name, schema: RegistrationTermSchema },
      { name: AdvisingCase.name, schema: AdvisingCaseSchema },
      { name: AcademicEmail.name, schema: AcademicEmailSchema },
      {
        name: StudentAcademicProfile.name,
        schema: StudentAcademicProfileSchema,
      },
      { name: Course.name, schema: CourseSchema },
      { name: CourseStaffAssignment.name, schema: CourseStaffAssignmentSchema },
      { name: SystemSettings.name, schema: SystemSettingsSchema },
    ]),
    UsersModule,
    EmailsModule,
  ],
  controllers: [
    StudentsController,
    StudentsExportController,
    StudentsTuitionController,
  ],
  providers: [StudentsService, StudentQueryService],
  exports: [StudentsService, StudentQueryService],
})
export class StudentsModule {}
