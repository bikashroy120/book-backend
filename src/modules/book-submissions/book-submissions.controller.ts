import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { MODERATION_ROLES } from '../../common/constants/roles';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import { CreateBookSubmissionDTO } from './dto/create-book-submission.dto';
import { BookSubmissionQueryDTO } from './dto/book-submission-query.dto';
import { ReviewBookSubmissionDTO } from './dto/review-book-submission.dto';
import { BookSubmissionsService } from './book-submissions.service';

@Controller('book-submissions')
export class BookSubmissionsController {
  constructor(private readonly submissions: BookSubmissionsService) {}

  @Post()
  @Roles(UserRole.AUTHOR)
  create(
    @CurrentUser() user: AuthUser,
    @Body() input: CreateBookSubmissionDTO,
  ) {
    return this.submissions.create(user, input);
  }

  @Get('mine')
  @Roles(UserRole.AUTHOR)
  findMine(
    @CurrentUser() user: AuthUser,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.submissions.findMine(user, page, limit);
  }

  @Get()
  @Roles(...MODERATION_ROLES)
  findAll(@Query() query: BookSubmissionQueryDTO) {
    return this.submissions.findAll(query);
  }

  @Patch(':id')
  @Roles(UserRole.AUTHOR)
  updateRevision(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() input: CreateBookSubmissionDTO,
  ) {
    return this.submissions.updateRevision(user, id, input);
  }

  @Patch(':id/review')
  @Roles(...MODERATION_ROLES)
  review(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() input: ReviewBookSubmissionDTO,
  ) {
    return this.submissions.review(user, id, input);
  }
}
