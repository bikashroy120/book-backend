import { Controller, Get, Query } from '@nestjs/common';
import { ADMIN_ROLES } from '../../common/constants/roles';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminBookRoyaltiesQueryDTO } from './dto/admin-book-royalties-query.dto';
import { RoyaltyService } from './royalty.service';

@Controller('admin/royalties')
@Roles(...ADMIN_ROLES)
export class AdminRoyaltiesController {
  constructor(private readonly royaltyService: RoyaltyService) {}

  /** Copies sold and royalty earned per book, from recorded royalty entries. */
  @Get('books')
  getBookRoyalties(@Query() query: AdminBookRoyaltiesQueryDTO) {
    return this.royaltyService.getAdminBookRoyalties(query);
  }
}
