import { IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationDTO } from '../../../common/dto/pagenation.dto';

export class AdminBookRoyaltiesQueryDTO extends PaginationDTO {
  /** Author profile id; omit for all authors. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  authorId?: string;
}
