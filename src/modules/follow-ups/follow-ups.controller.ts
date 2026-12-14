import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import {
  MODERATION_ROLES,
  STAFF_AND_MODERATION_ROLES,
} from '../../common/constants/roles';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import { AssignFollowUpDTO } from './dto/assign-follow-up.dto';
import { CreateFollowUpLogDTO } from './dto/create-follow-up-log.dto';
import { FollowUpQueryDTO } from './dto/follow-up-query.dto';
import { FollowUpStatsQueryDTO } from './dto/follow-up-stats-query.dto';
import { FollowUpsService } from './follow-ups.service';

@Controller('follow-ups')
@Roles(...STAFF_AND_MODERATION_ROLES)
export class FollowUpsController {
  constructor(private readonly followUps: FollowUpsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: FollowUpQueryDTO) {
    return this.followUps.list(user, query);
  }

  @Get('stats')
  stats(@CurrentUser() user: AuthUser, @Query() query: FollowUpStatsQueryDTO) {
    return this.followUps.stats(user, query);
  }

  @Get('assignees')
  @Roles(...MODERATION_ROLES)
  assignees() {
    return this.followUps.assignees();
  }

  @Get('customers')
  @Roles(...MODERATION_ROLES)
  listCustomers(
    @CurrentUser() user: AuthUser,
    @Query() query: FollowUpQueryDTO,
  ) {
    return this.followUps.listCustomers(user, query);
  }

  @Get(':customerId')
  details(
    @CurrentUser() user: AuthUser,
    @Param('customerId') customerId: string,
  ) {
    return this.followUps.customerDetails(user, customerId);
  }

  @Get(':customerId/history')
  history(
    @CurrentUser() user: AuthUser,
    @Param('customerId') customerId: string,
  ) {
    return this.followUps.history(user, customerId);
  }

  @Post(':customerId/assign')
  @Roles(...MODERATION_ROLES)
  assign(
    @CurrentUser() user: AuthUser,
    @Param('customerId') customerId: string,
    @Body() input: AssignFollowUpDTO,
  ) {
    return this.followUps.assign(user, customerId, input);
  }

  @Post(':customerId/logs')
  @Roles(UserRole.WORKER, ...MODERATION_ROLES)
  addLog(
    @CurrentUser() user: AuthUser,
    @Param('customerId') customerId: string,
    @Body() input: CreateFollowUpLogDTO,
  ) {
    return this.followUps.addLog(user, customerId, input);
  }
}
