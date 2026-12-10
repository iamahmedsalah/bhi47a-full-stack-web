import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  StreamableFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { MAX_QUIZ_IMAGE_BYTES, PERMISSIONS } from '@student-portal/shared';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/permissions.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/types/authenticated-request';
import {
  CommitBankImportDto,
  QueryQuestionBankDto,
  SaveBankQuestionDto,
  SelectBankQuestionsDto,
} from './dto/question-bank.dto';
import { QuestionBankService } from './services/question-bank.service';
import { QuizImageService } from './services/quiz-image.service';
import { Readable } from 'node:stream';

@ApiTags('Question bank')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles('admin', 'staff')
@Controller('admin/courses/:courseId/question-bank')
export class QuestionBankController {
  constructor(
    private readonly bank: QuestionBankService,
    private readonly images: QuizImageService,
  ) {}

  @Post('images')
  @ApiConsumes('multipart/form-data')
  @RequirePermissions(PERMISSIONS.QUIZZES_WRITE)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_QUIZ_IMAGE_BYTES } }),
  )
  async uploadImage(
    @Param('courseId') course: string,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    const authorized = await this.bank.authorize(course, user, true);
    if (!file?.buffer) throw new BadRequestException('Select an image');
    return this.images.upload(String(authorized._id), user._id, file.buffer);
  }

  @Get('images/:id')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @RequirePermissions(PERMISSIONS.QUIZZES_READ)
  async openImage(
    @Param('courseId') course: string,
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const authorized = await this.bank.authorize(course, user, false);
    const image = await this.images.open(String(authorized._id), id);
    return new StreamableFile(Readable.from(image.stream), {
      type: image.contentType,
    });
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @RequirePermissions(PERMISSIONS.QUIZZES_READ)
  list(
    @Param('courseId') course: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryQuestionBankDto,
  ) {
    return this.bank.list(course, user, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.QUIZZES_WRITE)
  create(
    @Param('courseId') course: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SaveBankQuestionDto,
  ) {
    return this.bank.create(course, user, dto);
  }

  @Post('selection')
  @RequirePermissions(PERMISSIONS.QUIZZES_READ)
  selectAll(
    @Param('courseId') course: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SelectBankQuestionsDto,
  ) {
    return this.bank.selectAll(course, user, dto);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.QUIZZES_WRITE)
  update(
    @Param('courseId') course: string,
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SaveBankQuestionDto,
  ) {
    return this.bank.update(course, id, user, dto);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.QUIZZES_WRITE)
  archive(
    @Param('courseId') course: string,
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.bank.archive(course, id, user);
  }

  @Patch(':id/restore')
  @RequirePermissions(PERMISSIONS.QUIZZES_WRITE)
  restore(
    @Param('courseId') course: string,
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.bank.restore(course, id, user);
  }

  @Delete(':id/permanent')
  @Roles('admin')
  @RequirePermissions(PERMISSIONS.QUIZZES_WRITE)
  remove(
    @Param('courseId') course: string,
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.bank.remove(course, id, user);
  }

  @Post('import/preview')
  @ApiConsumes('multipart/form-data')
  @RequirePermissions(PERMISSIONS.QUIZZES_WRITE)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }),
  )
  preview(
    @Param('courseId') course: string,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file?: { buffer: Buffer; originalname: string },
  ) {
    if (!file?.buffer)
      throw new BadRequestException('Select an Excel or CSV file');
    return this.bank.previewImport(
      course,
      user,
      file.buffer,
      file.originalname,
    );
  }

  @Post('import/commit')
  @RequirePermissions(PERMISSIONS.QUIZZES_WRITE)
  commit(
    @Param('courseId') course: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CommitBankImportDto,
  ) {
    return this.bank.commitImport(course, user, dto.questions);
  }
}
