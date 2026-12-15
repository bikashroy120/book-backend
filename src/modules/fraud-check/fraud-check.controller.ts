import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import {
  ADMIN_ROLES,
  STAFF_AND_MODERATION_ROLES,
  STAFF_ROLES,
} from '../../common/constants/roles';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import {
  FraudCheckOrderDTO,
  FraudCheckPhoneDTO,
  FraudLookupOrdersDTO,
  FraudLookupPhonesDTO,
  UpdateFraudCheckSettingsDTO,
} from './dto/fraud-check.dto';
import { FraudCheckService } from './fraud-check.service';

/**
 * Customer fraud check (courier delivery history from FraudBD).
 * Admins set the API key; staff check order phones.
 */
@Controller('fraud-check')
@Roles(...STAFF_ROLES)
export class FraudCheckController {
  constructor(private readonly fraud: FraudCheckService) {}

  // ---- Admin: settings ----------------------------------------------

  @Get('settings')
  @Roles(...ADMIN_ROLES)
  getSettings() {
    return this.fraud.getSettings();
  }

  @Put('settings')
  @Roles(...ADMIN_ROLES)
  updateSettings(
    @Body() dto: UpdateFraudCheckSettingsDTO,
    @CurrentUser() user: AuthUser,
  ) {
    return this.fraud.updateSettings(dto, user.id);
  }

  @Post('settings/test')
  @HttpCode(200)
  @Roles(...ADMIN_ROLES)
  test(@CurrentUser() user: AuthUser) {
    return this.fraud.testConnection(user.id);
  }

  // ---- Staff: checks -------------------------------------------------

  @Get('status')
  status() {
    return this.fraud.status();
  }

  /** Moderators may check phones too (customer follow-up calls). */
  @Post()
  @HttpCode(200)
  @Roles(...STAFF_AND_MODERATION_ROLES)
  check(@Body() dto: FraudCheckPhoneDTO, @CurrentUser() user: AuthUser) {
    return this.fraud.check(dto.phone, user.id, dto.refresh ?? false);
  }

  /** Saved reports by phone, e.g. on a customer profile (never calls FraudBD). */
  @Post('lookup')
  @HttpCode(200)
  @Roles(...STAFF_AND_MODERATION_ROLES)
  lookupPhones(@Body() dto: FraudLookupPhonesDTO) {
    return this.fraud.lookupPhones(dto.phones);
  }

  /** Saved results for the order list badges (never calls FraudBD). */
  @Post('orders/lookup')
  @HttpCode(200)
  lookup(@Body() dto: FraudLookupOrdersDTO) {
    return this.fraud.lookupOrders(dto.orderIds);
  }

  @Post('orders/:orderId')
  @HttpCode(200)
  checkOrder(
    @Param('orderId') orderId: string,
    @Body() dto: FraudCheckOrderDTO,
    @CurrentUser() user: AuthUser,
  ) {
    return this.fraud.checkOrder(orderId, user.id, dto.refresh ?? false);
  }
}
