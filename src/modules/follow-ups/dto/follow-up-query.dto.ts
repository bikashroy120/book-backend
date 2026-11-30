import { FollowUpStatus } from '@prisma/client';
import { IsIn, IsOptional, IsEnum } from 'class-validator';
import { PaginationDTO } from '../../../common/dto/pagenation.dto';

export class FollowUpQueryDTO extends PaginationDTO {
  @IsOptional()
  @IsEnum(FollowUpStatus)
  status?: FollowUpStatus;

  @IsOptional()
  @IsIn(['mine', 'all', 'unassigned'])
  scope?: 'mine' | 'all' | 'unassigned';
}
