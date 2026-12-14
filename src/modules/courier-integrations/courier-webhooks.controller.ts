import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Logger,
  Post,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { CourierProvider } from '@prisma/client';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { CourierIntegrationsService } from './courier-integrations.service';
import { asRecord, asString } from './providers/courier-http';
import { ShipmentsService } from './shipments.service';

/**
 * Pathao requires this fixed header on every webhook response to accept the
 * URL (taken from Pathao's official WooCommerce plugin).
 */
const PATHAO_HANDSHAKE_HEADER = 'X-Pathao-Merchant-Webhook-Integration-Secret';
const PATHAO_HANDSHAKE_VALUE = 'f3992ecc-59da-4cbe-a049-a13da2018d51';

/**
 * Incoming courier webhooks. Each courier sends the secret generated in
 * Courier Settings; the payload is only used to find the parcel, whose real
 * status is then read back from the courier API.
 */
@Public()
@SkipThrottle()
@Controller('courier-webhooks')
export class CourierWebhooksController {
  private readonly logger = new Logger(CourierWebhooksController.name);

  constructor(
    private readonly integrations: CourierIntegrationsService,
    private readonly shipments: ShipmentsService,
  ) {}

  private async process(provider: CourierProvider, body: unknown) {
    await this.integrations.markWebhookReceived(provider);
    const consignmentId = asString(asRecord(body).consignment_id);
    if (!consignmentId) return { handled: false };
    try {
      return await this.shipments.handleWebhook(provider, consignmentId);
    } catch (error) {
      // Acknowledge anyway; staff can still use "Sync Courier".
      this.logger.warn(
        `${provider} webhook for ${consignmentId} could not be applied: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return { handled: false };
    }
  }

  /** Steadfast: `Authorization: Bearer <secret>`. */
  @Post('steadfast')
  @HttpCode(200)
  async steadfast(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: unknown,
  ) {
    const token = authorization?.replace(/^Bearer\s+/i, '');
    if (
      !(await this.integrations.verifyWebhook(CourierProvider.STEADFAST, token))
    ) {
      throw new UnauthorizedException('Invalid webhook token');
    }
    await this.process(CourierProvider.STEADFAST, body);
    return { status: 'success', message: 'Webhook received' };
  }

  /** Pathao: `X-PATHAO-Signature: <secret>`; reply 202 + handshake header. */
  @Post('pathao')
  @HttpCode(202)
  async pathao(
    @Headers('x-pathao-signature') signature: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader(PATHAO_HANDSHAKE_HEADER, PATHAO_HANDSHAKE_VALUE);
    if (
      !(await this.integrations.verifyWebhook(
        CourierProvider.PATHAO,
        signature,
      ))
    ) {
      throw new UnauthorizedException('Invalid webhook signature');
    }
    if (asString(asRecord(body).event) === 'webhook_integration') {
      await this.integrations.markWebhookReceived(CourierProvider.PATHAO);
      return { message: 'Successfully accepted webhook_integration' };
    }
    await this.process(CourierProvider.PATHAO, body);
    return { message: 'Webhook received' };
  }
}
