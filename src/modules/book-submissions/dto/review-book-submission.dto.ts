import { BookSubmissionStatus } from '@prisma/client';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class ReviewBookSubmissionDTO {
  @IsIn([
    BookSubmissionStatus.APPROVED,
    BookSubmissionStatus.REVISION_REQUESTED,
    BookSubmissionStatus.REJECTED,
  ])
  status!: BookSubmissionStatus;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  reviewNote?: string | null;
}
