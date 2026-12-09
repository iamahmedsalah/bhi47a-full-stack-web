import {
  Controller,
  Get,
  Header,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { GradesService } from './grades.service';
import {
  SaveGradeDto,
  QueryGradeDto,
  PublishGradesDto,
  PreviewStudentReleaseDto,
  PreviewPublishedStudentResultsDto,
  UpdateGradesSettingsDto,
  RecalculateAcademicProgressDto,
  AuditAcademicWarningsDto,
  UpdateGradeDto,
  ControlResultPolicyDto,
  ResetControlCourseDto,
} from './dto/grade.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/permissions.decorator';
import { ParseObjectIdPipe } from '../../common/pipes/parse-objectid.pipe';
import { PERMISSIONS } from '@student-portal/shared';
import type { AuthenticatedUser } from '../auth/types/authenticated-request';

@ApiTags('Grades')
@Controller()
export class GradesController {
  constructor(private readonly gradesService: GradesService) {}

  @Post('admin/grades/control-course/reset')
  @Roles('admin')
  resetControlCourse(
    @Body() dto: ResetControlCourseDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.gradesService.resetControlCourse(dto, user);
  }

  @Post('admin/grades/release-preview')
  @Roles('admin', 'staff')
  @RequirePermissions(PERMISSIONS.GRADES_PUBLISH)
  previewRelease(
    @Body() dto: PublishGradesDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.gradesService.previewControlRelease(dto, user);
  }

  @Post('admin/grades/release-preview/student')
  @Header('Cache-Control', 'private, no-store')
  @Roles('admin', 'staff')
  @RequirePermissions(PERMISSIONS.GRADES_PUBLISH)
  previewStudentRelease(
    @Body() dto: PreviewStudentReleaseDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.gradesService.previewStudentRelease(dto, user);
  }

  @Post('admin/grades/published/student-preview')
  @Header('Cache-Control', 'private, no-store')
  @Roles('admin', 'staff')
  @RequirePermissions(
    PERMISSIONS.GRADES_PUBLISH,
    PERMISSIONS.CONTROL_SHEETS_VIEW,
  )
  previewPublishedStudentResults(
    @Body() dto: PreviewPublishedStudentResultsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.gradesService.previewPublishedStudentResults(dto, user);
  }

  @Get('admin/grades/control-release-history/:id')
  @Roles('admin', 'staff')
  @RequirePermissions(PERMISSIONS.GRADES_READ)
  releaseHistory(
    @Param('id', ParseObjectIdPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.gradesService.controlReleaseHistory(id, user);
  }

  @Post('admin/grades/control-jobs/retry')
  @Roles('admin')
  retryControlJobs() {
    return this.gradesService.scheduleControlReleases();
  }

  @Get('admin/grades/control-policy/:id')
  @Roles('admin')
  resultPolicy(@Param('id', ParseObjectIdPipe) id: string) {
    return this.gradesService.getControlPolicy(id);
  }

  @Patch('admin/grades/control-policy/:id')
  @Roles('admin')
  updateResultPolicy(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: ControlResultPolicyDto,
    @CurrentUser('_id') actorId: string,
  ) {
    return this.gradesService.updateControlPolicy(id, dto, actorId);
  }

  // ─── Student Self Endpoints ──────────────────────────────────────

  @Get('students/me/results')
  @Roles('student')
  @ApiOperation({
    summary: 'Get current student midterm and final exam results',
  })
  async getMyResults(@CurrentUser('_id') studentId: string) {
    return this.gradesService.findStudentResults(studentId);
  }

  @Get('students/me/results-page')
  @Roles('student')
  @Header('Cache-Control', 'private, no-store')
  async getMyResultsPage(@CurrentUser('_id') studentId: string) {
    return this.gradesService.getStudentResultsPage(studentId);
  }

  @Get('students/me/course-quizzes')
  @Roles('student')
  @ApiOperation({
    summary: 'Get current student quiz grades grouped by course',
  })
  async getMyQuizzes(@CurrentUser('_id') studentId: string) {
    return this.gradesService.findStudentQuizzes(studentId);
  }

  @Header('Cache-Control', 'private, no-store')
  @Get('students/me/results-window')
  @Roles('student')
  @ApiOperation({
    summary: 'Check if grades publishing window is open for current student',
  })
  async getMyResultsWindow(@CurrentUser('_id') studentId: string) {
    return this.gradesService.getStudentResultsPageStatus(studentId);
  }

  // ─── Admin Endpoints ─────────────────────────────────────────────

  @Get('admin/grades/settings')
  @Roles('admin', 'staff')
  @RequirePermissions(
    PERMISSIONS.GRADES_VISIBILITY_MANAGE,
    PERMISSIONS.CONTROL_SCOPE_ALL,
  )
  @ApiOperation({
    summary: 'Get current grades system publishing window and settings',
  })
  async getSettings() {
    return this.gradesService.getGradesSettings();
  }

  @Patch('admin/grades/settings')
  @Roles('admin', 'staff')
  @RequirePermissions(
    PERMISSIONS.GRADES_VISIBILITY_MANAGE,
    PERMISSIONS.CONTROL_SCOPE_ALL,
  )
  @ApiOperation({
    summary: 'Update grades system publishing window and settings',
  })
  async updateSettings(
    @Body() dto: UpdateGradesSettingsDto,
    @CurrentUser('_id') userId: string,
  ) {
    return this.gradesService.updateGradesSettings(dto, userId);
  }

  @Get('admin/grades')
  @Roles('admin', 'staff')
  @RequirePermissions(PERMISSIONS.GRADES_READ)
  @ApiOperation({ summary: 'List and filter all grades (Admin/Staff)' })
  async findAll(
    @Query() query: QueryGradeDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.gradesService.findAll(query, user);
  }

  @Get('admin/grades/export')
  @Roles('admin', 'staff')
  @RequirePermissions(PERMISSIONS.GRADES_READ, PERMISSIONS.GRADES_EXPORT)
  exportRows(
    @Query() query: QueryGradeDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.gradesService.findAll(query, user);
  }

  @Post('admin/grades')
  @Roles('admin', 'staff')
  @RequirePermissions(PERMISSIONS.GRADES_WRITE)
  @ApiOperation({ summary: 'Add or update single grade manually (Admin)' })
  async saveGrade(
    @Body() dto: SaveGradeDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    this.assertPublicationField(dto, user);
    return this.gradesService.saveGrade(dto, user);
  }

  @Patch('admin/grades/:id')
  @Roles('admin', 'staff')
  @RequirePermissions(PERMISSIONS.GRADES_WRITE)
  @ApiOperation({ summary: 'Edit specific grade (Admin)' })
  async update(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: UpdateGradeDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    this.assertPublicationField(dto, user);
    return this.gradesService.update(id, dto, user);
  }

  private assertPublicationField(
    dto: { isPublished?: boolean },
    user: AuthenticatedUser,
  ) {
    if (
      dto.isPublished !== undefined &&
      user.role !== 'admin' &&
      !user.permissions?.includes(PERMISSIONS.GRADES_PUBLISH)
    ) {
      throw new ForbiddenException('Publication requires grades.publish');
    }
  }

  @Delete('admin/grades/:id')
  @Roles('admin', 'staff')
  @RequirePermissions(PERMISSIONS.GRADES_DELETE)
  @ApiOperation({ summary: 'Delete specific grade (Admin)' })
  async remove(
    @Param('id', ParseObjectIdPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.gradesService.remove(id, user);
  }

  @Post('admin/grades/publish')
  @Roles('admin', 'staff')
  @RequirePermissions(PERMISSIONS.GRADES_PUBLISH)
  @ApiOperation({
    summary: 'Publish or hide midterm/final results in bulk (Admin)',
  })
  async publishGrades(
    @Body() dto: PublishGradesDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    if (dto.courseIds !== undefined)
      return this.gradesService.publishSelectedControlReleases(dto, user);
    return this.gradesService.publishGrades(
      {
        ...dto,
        ...(dto.isPublished
          ? { releaseDigests: dto.releaseDigests ?? {} }
          : {}),
      },
      user._id,
      user,
    );
  }

  @Post('admin/grades/recalculate-progress')
  @Roles('admin', 'staff')
  @RequirePermissions(PERMISSIONS.GRADES_WRITE, PERMISSIONS.CONTROL_SCOPE_ALL)
  @ApiOperation({
    summary:
      'Recalculate GPA, completed courses, and automatic level promotion',
  })
  async recalculateAcademicProgress(
    @Body() dto: RecalculateAcademicProgressDto,
  ) {
    return this.gradesService.recalculateAcademicProgress({
      studentCode: dto.studentCode,
      dryRun: dto.dryRun,
      maxAllowedCarriedCourses: dto.maxAllowedCarriedCourses,
    });
  }

  @Post('admin/grades/audit-warnings')
  @Roles('admin', 'staff')
  @RequirePermissions(PERMISSIONS.GRADES_WRITE, PERMISSIONS.CONTROL_SCOPE_ALL)
  @ApiOperation({
    summary:
      'Audit student CGPA under 2.00 threshold and update academic warnings',
  })
  async auditAcademicWarnings(@Body() dto: AuditAcademicWarningsDto) {
    return this.gradesService.auditAcademicWarnings({
      dryRun: dto.dryRun,
    });
  }
}
