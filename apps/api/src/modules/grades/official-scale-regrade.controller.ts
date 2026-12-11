import {
  Body,
  Controller,
  Param,
  ParseIntPipe,
  Post,
  Query,
  DefaultValuePipe,
} from '@nestjs/common';
import { IsIn, Matches } from 'class-validator';
import { SEMESTER_VALUES, type Semester } from '@student-portal/shared';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { OfficialScaleRegradeService } from './official-scale-regrade.service';

class RegradeScopeDto {
  @Matches(/^\d{4}-\d{4}$/)
  academicYear!: string;

  @IsIn(SEMESTER_VALUES)
  semester!: Semester;
}

class StartRegradeDto extends RegradeScopeDto {
  @Matches(/^[a-f0-9]{64}$/)
  digest!: string;
}

@Controller('admin/grades/official-scale')
@Roles('admin')
export class OfficialScaleRegradeController {
  constructor(private readonly regrades: OfficialScaleRegradeService) {}

  @Post('preview')
  preview(
    @Body() scope: RegradeScopeDto,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
  ) {
    return this.regrades.preview(
      { academicYear: scope.academicYear, semester: scope.semester },
      Math.max(1, page),
    );
  }

  @Post('status')
  status(@Body() scope: RegradeScopeDto) {
    return this.regrades.latest({
      academicYear: scope.academicYear,
      semester: scope.semester,
    });
  }

  @Post('start')
  start(@Body() dto: StartRegradeDto, @CurrentUser('_id') actor: string) {
    return this.regrades.start(
      { academicYear: dto.academicYear, semester: dto.semester },
      dto.digest,
      actor,
    );
  }

  @Post(':id/process')
  process(@Param('id') id: string) {
    return this.regrades.process(id);
  }
}
