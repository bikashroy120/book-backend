import { BookSubmissionStatus } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';
import { PaginationDTO } from '../../../common/dto/pagenation.dto';

export class BookSubmissionQueryDTO extends PaginationDTO {
  @IsOptional()
  @IsEnum(BookSubmissionStatus)
  status?: BookSubmissionStatus;
}
