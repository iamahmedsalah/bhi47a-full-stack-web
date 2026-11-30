import { IsIn, IsMongoId, IsOptional, Matches } from 'class-validator';

export class ControlPetitionNotificationsQueryDto {
  @IsOptional()
  @Matches(/^\d{1,13}:[a-f\d]{24}$/i)
  cursor?: string;

  @IsOptional()
  @Matches(/^\d{1,13}:[a-f\d]{24}$/i)
  after?: string;

  @IsOptional()
  @IsIn(['all', 'unread'])
  read?: 'all' | 'unread';
}

export class ReadControlPetitionNotificationDto {
  @IsMongoId()
  petitionId!: string;

  @IsIn(['submitted', 'decided'])
  kind!: 'submitted' | 'decided';
}
