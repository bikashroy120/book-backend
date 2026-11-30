import { FollowUpStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsDate,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateFollowUpLogDTO {
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  note!: string;

  @IsOptional()
  @IsEnum(FollowUpStatus)
  status?: FollowUpStatus;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  nextFollowUpAt?: Date | null;
}
