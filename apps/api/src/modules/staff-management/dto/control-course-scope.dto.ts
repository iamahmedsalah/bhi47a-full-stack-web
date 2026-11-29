import { IsIn, IsMongoId, Matches } from 'class-validator';
import {
  SEMESTER_VALUES,
  type ControlCourseScope,
} from '@student-portal/shared';

export class ControlCourseScopeDto implements ControlCourseScope {
  @IsMongoId()
  courseId!: string;

  @Matches(/^\d{4}-\d{4}$/)
  academicYear!: string;

  @IsIn(SEMESTER_VALUES)
  semester!: ControlCourseScope['semester'];
}
