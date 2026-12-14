import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CourierIntegration,
  CourierProvider,
  PaymentMethod,
  Prisma,
} from '@prisma/client';
import type { Response } from 'express';
import { PrismaService } from '../../core/database/prisma.service';
import { OrderManagementService } from '../order-management/order-management.service';
import { CourierIntegrationsService } from './courier-integrations.service';
import { CourierWebhooksController } from './courier-webhooks.controller';
import { recipientFromOrder, ShipmentsService } from './shipments.service';

const config = {
  get: () => undefined,
  getOrThrow: () => 'test-access-token-secret-value',
} as unknown as ConfigService;

function setup() {
  let stored: Partial<CourierIntegration> | null = null;
  const prisma = {
    courierIntegration: {
      findUnique: jest.fn(() => Promise.resolve(stored)),
      upsert: jest.fn(
        ({ create, update }: { create: object; update: object }) => {
          stored = { ...(stored ?? create), ...update };
          return Promise.resolve(stored);
        },
      ),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  } as unknown as PrismaService;
  const integrations = new CourierIntegrationsService(prisma, config);
  const handleWebhook = jest.fn().mockResolvedValue({ handled: true });
  const shipments = { handleWebhook } as unknown as ShipmentsService;
  const controller = new CourierWebhooksController(integrations, shipments);
  return { integrations, handleWebhook, controller };
}

describe('courier webhooks', () => {
  it('only accepts the generated secret', async () => {
    const { integrations } = setup();
    expect(
      await integrations.verifyWebhook(CourierProvider.STEADFAST, 'anything'),
    ).toBe(false); // no secret configured yet

    const { secret, integration } = await integrations.rotateWebhookSecret(
      CourierProvider.STEADFAST,
      'admin',
    );
    expect(integration.webhook).toMatchObject({
      enabled: true,
      hint: `••••${secret.slice(-4)}`,
    });
    expect(
      await integrations.verifyWebhook(CourierProvider.STEADFAST, secret),
    ).toBe(true);
    expect(
      await integrations.verifyWebhook(CourierProvider.STEADFAST, `${secret}x`),
    ).toBe(false);
  });

  it('rejects Steadfast calls with a wrong bearer token', async () => {
    const { integrations, controller, handleWebhook } = setup();
    const { secret } = await integrations.rotateWebhookSecret(
      CourierProvider.STEADFAST,
      'admin',
    );
    await expect(
      controller.steadfast('Bearer wrong', { consignment_id: 1 }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    await expect(
      controller.steadfast(`Bearer ${secret}`, {
        consignment_id: 1424107,
        status: 'delivered',
      }),
    ).resolves.toMatchObject({ status: 'success' });
    expect(handleWebhook).toHaveBeenCalledWith(
      CourierProvider.STEADFAST,
      '1424107',
    );
  });

  it('answers the Pathao handshake with the integration header', async () => {
    const { integrations, controller, handleWebhook } = setup();
    const { secret } = await integrations.rotateWebhookSecret(
      CourierProvider.PATHAO,
      'admin',
    );
    const setHeader = jest.fn();
    const response = { setHeader } as unknown as Response;

    await expect(
      controller.pathao(secret, { event: 'webhook_integration' }, response),
    ).resolves.toEqual({
      message: 'Successfully accepted webhook_integration',
    });
    expect(setHeader).toHaveBeenCalledWith(
      'X-Pathao-Merchant-Webhook-Integration-Secret',
      'f3992ecc-59da-4cbe-a049-a13da2018d51',
    );
    expect(handleWebhook).not.toHaveBeenCalled();

    await controller.pathao(
      secret,
      { event: 'order.delivered', consignment_id: 'DL1' },
      response,
    );
    expect(handleWebhook).toHaveBeenCalledWith(CourierProvider.PATHAO, 'DL1');
  });
});

describe('bulk booking', () => {
  const baseOrder = {
    id: 'o1',
    orderNo: 'ORD-1',
    shipName: null,
    shipPhone: null,
    shipAddress: null,
    shipDistrict: 'Dhaka',
    paymentMethod: PaymentMethod.COD,
    dueAmount: new Prisma.Decimal('520.00'),
    address: {
      fullName: 'Rahim Uddin',
      phone: '+8801711111111',
      details: 'House 12, Road 5',
      upazila: 'Dhanmondi',
      district: 'Dhaka',
      division: 'Dhaka',
    },
    customer: null,
    shop: null,
    orderItems: [{ quantity: 2, titleSnapshot: 'Book A' }],
  };

  it('builds the recipient from the saved address', () => {
    expect(recipientFromOrder(baseOrder)).toEqual({
      recipient: {
        recipientName: 'Rahim Uddin',
        recipientPhone: '01711111111',
        recipientAddress: 'House 12, Road 5, Dhanmondi, Dhaka, Dhaka',
        codAmount: 520,
        itemDescription: 'Book A x2',
      },
      problems: [],
    });
    expect(
      recipientFromOrder({
        ...baseOrder,
        paymentMethod: PaymentMethod.BKASH,
        address: null,
      }).problems,
    ).toEqual([
      'recipient name is missing',
      'phone number is not valid',
      'address is too short',
    ]);
  });

  it('books valid orders and reports the rest', async () => {
    const prisma = {
      order: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            baseOrder,
            { ...baseOrder, id: 'o2', orderNo: 'ORD-2', address: null },
          ]),
      },
    } as unknown as PrismaService;
    const service = new ShipmentsService(
      prisma,
      {} as CourierIntegrationsService,
      {} as OrderManagementService,
    );
    const create = jest.spyOn(service, 'create').mockResolvedValue({
      shipment: { consignmentId: '99', trackingCode: 'T99' },
    } as never);

    const result = await service.bulkCreate('staff-1', {
      provider: CourierProvider.STEADFAST,
      orderIds: ['o1', 'o2', 'missing'],
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ booked: 1, failed: 2 });
    expect(result.results.map((r) => [r.orderId, r.ok])).toEqual([
      ['o1', true],
      ['o2', false],
      ['missing', false],
    ]);
  });
});
