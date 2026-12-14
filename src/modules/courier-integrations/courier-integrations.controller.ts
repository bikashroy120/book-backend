import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { CourierProvider } from '@prisma/client';
import type { Request } from 'express';
import { ADMIN_ROLES, STAFF_ROLES } from '../../common/constants/roles';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import { CourierIntegrationsService } from './courier-integrations.service';
import {
  BulkShipmentDTO,
  CancelShipmentDTO,
  CourierQuoteDTO,
  CreateShipmentDTO,
  SetCourierStatusDTO,
  ShipmentsQueryDTO,
  UpdateCourierIntegrationDTO,
} from './dto/courier-integration.dto';
import { ShipmentsService } from './shipments.service';

const providerPipe = new ParseEnumPipe(CourierProvider);

/** Public URL couriers should call, based on how this request reached us. */
function webhookUrl(request: Request, provider: CourierProvider) {
  const header = (name: string) => {
    const value = request.headers[name];
    return (Array.isArray(value) ? value[0] : value)?.split(',')[0].trim();
  };
  const proto = header('x-forwarded-proto') || request.protocol;
  const host = header('x-forwarded-host') || request.get('host');
  return `${proto}://${host}/api/v1/courier-webhooks/${provider.toLowerCase()}`;
}

/**
 * Courier API integrations (Steadfast, Pathao).
 * Admins manage credentials; staff book and track parcels.
 */
@Controller('courier-integrations')
@Roles(...STAFF_ROLES)
export class CourierIntegrationsController {
  constructor(
    private readonly integrations: CourierIntegrationsService,
    private readonly shipments: ShipmentsService,
  ) {}

  // ---- Staff: dispatch ------------------------------------------------

  @Get('active')
  listActive() {
    return this.integrations.listActive();
  }

  @Get('pathao/stores')
  pathaoStores() {
    return this.integrations.pathaoStores();
  }

  @Get('pathao/cities')
  pathaoCities() {
    return this.integrations.pathaoCities();
  }

  @Get('pathao/cities/:cityId/zones')
  pathaoZones(@Param('cityId', ParseIntPipe) cityId: number) {
    return this.integrations.pathaoZones(cityId);
  }

  @Get('pathao/zones/:zoneId/areas')
  pathaoAreas(@Param('zoneId', ParseIntPipe) zoneId: number) {
    return this.integrations.pathaoAreas(zoneId);
  }

  /** Delivery charge before booking (Pathao API / Steadfast rate card). */
  @Post('quote')
  @HttpCode(200)
  quote(@Body() input: CourierQuoteDTO) {
    return this.integrations.quote(input);
  }

  @Get('shipments')
  listShipments(@Query() query: ShipmentsQueryDTO) {
    return this.shipments.list(query);
  }

  @Post('shipments')
  createShipment(
    @CurrentUser() user: AuthUser,
    @Body() input: CreateShipmentDTO,
  ) {
    return this.shipments.create(user.id, input);
  }

  @Post('shipments/bulk')
  bulkCreate(@CurrentUser() user: AuthUser, @Body() input: BulkShipmentDTO) {
    return this.shipments.bulkCreate(user.id, input);
  }

  @Post('shipments/sync-open')
  syncOpen(@CurrentUser() user: AuthUser) {
    return this.shipments.syncOpen(user.id);
  }

  @Post('shipments/:id/sync')
  syncShipment(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.shipments.sync(user.id, id);
  }

  @Post('shipments/:id/cancel')
  @HttpCode(200)
  cancelShipment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() input: CancelShipmentDTO,
  ) {
    return this.shipments.cancel(user.id, id, input);
  }

  @Post('shipments/:id/detach')
  detachShipment(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.shipments.detach(user.id, id);
  }

  // ---- Admin: settings --------------------------------------------------

  @Roles(...ADMIN_ROLES)
  @Get()
  async list(@Req() request: Request) {
    const views = await this.integrations.list();
    return views.map((view) => ({
      ...view,
      webhook: { ...view.webhook, url: webhookUrl(request, view.provider) },
    }));
  }

  @Roles(...ADMIN_ROLES)
  @Post(':provider/webhook-secret')
  async rotateWebhookSecret(
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
    @Param('provider', providerPipe) provider: CourierProvider,
  ) {
    const result = await this.integrations.rotateWebhookSecret(
      provider,
      user.id,
    );
    return {
      ...result,
      integration: {
        ...result.integration,
        webhook: {
          ...result.integration.webhook,
          url: webhookUrl(request, provider),
        },
      },
    };
  }

  @Roles(...ADMIN_ROLES)
  @Delete(':provider/webhook-secret')
  async disableWebhook(
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
    @Param('provider', providerPipe) provider: CourierProvider,
  ) {
    const view = await this.integrations.disableWebhook(provider, user.id);
    return {
      ...view,
      webhook: { ...view.webhook, url: webhookUrl(request, provider) },
    };
  }

  @Roles(...ADMIN_ROLES)
  @Put(':provider')
  update(
    @CurrentUser() user: AuthUser,
    @Param('provider', providerPipe) provider: CourierProvider,
    @Body() input: UpdateCourierIntegrationDTO,
  ) {
    return this.integrations.update(provider, input, user.id);
  }

  @Roles(...ADMIN_ROLES)
  @Patch(':provider/status')
  setStatus(
    @CurrentUser() user: AuthUser,
    @Param('provider', providerPipe) provider: CourierProvider,
    @Body() input: SetCourierStatusDTO,
  ) {
    return this.integrations.setStatus(provider, input.isActive, user.id);
  }

  @Roles(...ADMIN_ROLES)
  @Post(':provider/test')
  test(@Param('provider', providerPipe) provider: CourierProvider) {
    return this.integrations.test(provider);
  }
}
