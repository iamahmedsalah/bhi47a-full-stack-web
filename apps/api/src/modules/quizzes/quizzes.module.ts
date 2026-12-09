import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Quiz, QuizSchema } from './schemas/quiz.schema';
import {
  QuizSubmission,
  QuizSubmissionSchema,
} from './schemas/quiz-submission.schema';
import { QuizAttempt, QuizAttemptSchema } from './schemas/quiz-attempt.schema';
import { Course, CourseSchema } from '../courses/schemas/course.schema';
import {
  CourseRegistration,
  CourseRegistrationSchema,
} from '../registrations/schemas/course-registration.schema';
import {
  StudentProfile,
  StudentProfileSchema,
} from '../students/schemas/student-profile.schema';
import { NotificationsModule } from '../notifications/notifications.module';
import { User, UserSchema } from '../users/schemas/user.schema';
import { QuizzesController } from './quizzes.controller';
import { QuizzesService } from './quizzes.service';
import { QuizQuestionExcelService } from './services/quiz-question-excel.service';
import {
  QuestionBankQuestion,
  QuestionBankSchema,
} from './schemas/question-bank.schema';
import { QuestionBankController } from './question-bank.controller';
import { QuestionBankService } from './services/question-bank.service';
import { QuizImage, QuizImageSchema } from './schemas/quiz-image.schema';
import { QuizImageService } from './services/quiz-image.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Quiz.name, schema: QuizSchema },
      { name: QuizSubmission.name, schema: QuizSubmissionSchema },
      { name: QuizAttempt.name, schema: QuizAttemptSchema },
      { name: QuestionBankQuestion.name, schema: QuestionBankSchema },
      { name: QuizImage.name, schema: QuizImageSchema },
      { name: Course.name, schema: CourseSchema },
      { name: CourseRegistration.name, schema: CourseRegistrationSchema },
      { name: StudentProfile.name, schema: StudentProfileSchema },
      { name: User.name, schema: UserSchema },
    ]),
    NotificationsModule,
  ],
  controllers: [QuizzesController, QuestionBankController],
  providers: [
    QuizzesService,
    QuizQuestionExcelService,
    QuestionBankService,
    QuizImageService,
  ],
  exports: [QuizzesService, QuizQuestionExcelService],
})
export class QuizzesModule {}
