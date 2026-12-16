import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ADMIN_ROLES } from '../../common/constants/roles';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CreateBookBundleDTO } from './dto/create-book-bundle.dto';
import { UpdateBookBundleDTO } from './dto/update-book-bundle.dto';
import { BookBundlesService } from './book-bundles.service';

@Controller('packages')
@Roles(...ADMIN_ROLES)
export class BookBundlesController {
  constructor(private readonly bundles: BookBundlesService) {}

  @Get()
  findAdmin() {
    return this.bundles.findAdmin();
  }

  @Post()
  create(@Body() input: CreateBookBundleDTO) {
    return this.bundles.create(input);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() input: UpdateBookBundleDTO) {
    return this.bundles.update(id, input);
  }
}

@Public()
@Controller('store/packages')
export class StoreBookBundlesController {
  constructor(private readonly bundles: BookBundlesService) {}

  @Get()
  findPublic() {
    return this.bundles.findPublic();
  }

  @Get(':slug')
  findPublicBySlug(@Param('slug') slug: string) {
    return this.bundles.findPublicBySlug(slug);
  }
}
