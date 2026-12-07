import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class StartGoogleLinkDto {
  @ApiProperty({ example: 'student@gmail.com' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  email!: string;
}

export class UpdateGoogleSignInSettingsDto {
  // Validate the original JSON value before global implicit boolean conversion.
  @Transform(
    ({ obj }: { obj: Record<string, unknown> }) => obj.studentLoginEnabled,
  )
  @IsBoolean()
  studentLoginEnabled!: boolean;
}
