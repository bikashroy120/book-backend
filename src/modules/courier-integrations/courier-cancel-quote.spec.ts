import { ConfigService } from '@nestjs/config';
import {
  CourierIntegration,
  CourierProvider,
  DeliveryStatus,
  OrderStatus,
} from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { OrderManagementService } from '../order-management/order-management.service';
import { CourierIntegrationsService } from './courier-integrations.service';
import { CourierFetch } from './providers/courier-http';
import { codRateFrom, PathaoClient } from './providers/pathao.client';
import { estimateFromRateCard, guessZone } from './providers/rate-table';
import { ShipmentsService } from './shipments.service';

const config = {
  get: () => undefined,
  getOrThrow: () => 'test-access-token-secret-value',
} as unknown as ConfigService;

function fakeFetch(
  responses: { status: number; body: unknown }[],
): jest.MockedFunction<CourierFetch> {
  const queue = [...responses];
  return jest.fn<ReturnType<CourierFetch>, Parameters<CourierFetch>>(() => {
    const next = queue.shift();
    if (!next) throw new Error('unexpected request');
    return Promise.resolve({
      status: next.status,
      text: () => Promise.resolve(JSON.stringify(next.body)),
    });
  });
}

const pathaoClient = (fetcher: CourierFetch) =>
  new PathaoClient(
    { clientId: 'id', clientSecret: 'cs', username: 'u', password: 'p' },
    false,
    () => Promise.resolve('tok'),
    fetcher,
  );

describe('PathaoClient cancel and price plan', () => {
  it('cancels a consignment with bearer auth', async () => {
    const fetcher = fakeFetch([
      { status: 200, body: { message: 'Order cancelled', data: {} } },
    ]);
    await expect(pathaoClient(fetcher).cancelOrder('DL1212')).resolves.toBe(
      'Order cancelled',
    );
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe(
      'https://api-hermes.pathao.com/aladdin/api/v1/orders/DL1212/cancel',
    );
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer tok');
  });

  it('passes on the reason Pathao refuses a cancel', async () => {
    const fetcher = fakeFetch([
      { status: 422, body: { message: 'Order already picked' } },
    ]);
    await expect(
      pathaoClient(fetcher).cancelOrder('DL1212'),
    ).rejects.toMatchObject({ status: 422, message: 'Order already picked' });
  });

  it('reads the price plan', async () => {
    const fetcher = fakeFetch([
      {
        status: 200,
        body: {
          data: {
            price: 80,
            discount: 10,
            promo_discount: 0,
            plan_id: 69,
            cod_enabled: 1,
            cod_percentage: 0.01,
            additional_charge: 0,
            final_price: 70,
          },
        },
      },
    ]);
    const plan = await pathaoClient(fetcher).priceQuote({
      storeId: 7,
      itemType: 2,
      deliveryType: 48,
      itemWeight: 0.5,
      recipientCity: 1,
      recipientZone: 298,
    });
    expect(plan).toMatchObject({
      price: 80,
      discount: 10,
      finalPrice: 70,
      codEnabled: true,
      codRate: 0.01,
      planId: 69,
    });
    expect(JSON.parse(fetcher.mock.calls[0][1].body!)).toEqual({
      store_id: 7,
      item_type: 2,
      delivery_type: 48,
      item_weight: 0.5,
      recipient_city: 1,
      recipient_zone: 298,
    });
  });

  it('reads the COD percentage as a fraction or a percent', () => {
    expect(codRateFrom(0.01)).toBe(0.01);
    expect(codRateFrom(1)).toBe(0.01);
    expect(codRateFrom(undefined)).toBe(0);
  });
});

describe('rate card', () => {
  const card = {
    insideDhaka: 60,
    outsideDhaka: 120,
    extraPerKg: 20,
    codPercent: 1,
  };

  it('adds extra weight and COD charges', () => {
    expect(
      estimateFromRateCard(card, {
        zone: 'OUTSIDE_DHAKA',
        weight: 2.2,
        codAmount: 1000,
      }),
    ).toEqual({
      baseCharge: 120,
      weightCharge: 40,
      deliveryCharge: 160,
      codCharge: 10,
      totalCharge: 170,
    });
    expect(
      estimateFromRateCard(card, {
        zone: 'INSIDE_DHAKA',
        weight: 1,
        codAmount: 0,
      }),
    ).toMatchObject({ deliveryCharge: 60, codCharge: 0, totalCharge: 60 });
  });

  it('uses the outside rate for an unset suburb rate, and needs base rates', () => {
    expect(
      estimateFromRateCard(card, {
        zone: 'SUB_DHAKA',
        weight: 0.5,
        codAmount: 0,
      })?.deliveryCharge,
    ).toBe(120);
    expect(
      estimateFromRateCard(
        { outsideDhaka: 120 },
        { zone: 'INSIDE_DHAKA', weight: 0.5, codAmount: 0 },
      ),
    ).toBeNull();
  });

  it('guesses the zone from the address', () => {
    expect(guessZone('House 1, Dhanmondi, Dhaka')).toBe('INSIDE_DHAKA');
    expect(guessZone('Bank Town, Savar, Dhaka')).toBe('SUB_DHAKA');
    expect(guessZone('Zindabazar, Sylhet')).toBe('OUTSIDE_DHAKA');
  });
});

function integrationRow(
  service: CourierIntegrationsService,
  provider: CourierProvider,
  settings: unknown = null,
): CourierIntegration {
  const box = (
    service as unknown as { box: { encryptJson(value: unknown): string } }
  ).box;
  const credentials =
    provider === CourierProvider.PATHAO
      ? { clientId: 'id', clientSecret: 'cs', username: 'u', password: 'p' }
      : { apiKey: 'key1234', secretKey: 'secret' };
  return {
    provider,
    isActive: true,
    sandbox: false,
    credentials: box.encryptJson(credentials),
    settings: settings as CourierIntegration['settings'],
    accessToken: null,
    accessTokenExpiresAt: null,
    lastTestedAt: null,
    lastTestOk: null,
    lastTestMessage: null,
    webhookSecret: null,
    lastWebhookAt: null,
    updatedById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe('CourierIntegrationsService.quote', () => {
  function setup(provider: CourierProvider, settings: unknown) {
    const prisma = {
      courierIntegration: { findUnique: jest.fn(), update: jest.fn() },
    };
    const service = new CourierIntegrationsService(
      prisma as unknown as PrismaService,
      config,
    );
    prisma.courierIntegration.findUnique.mockResolvedValue(
      integrationRow(service, provider, settings),
    );
    return service;
  }

  it('estimates Steadfast from the rate card and guesses the zone', async () => {
    const service = setup(CourierProvider.STEADFAST, {
      rates: { insideDhaka: 60, outsideDhaka: 120, codPercent: 1 },
    });
    const quote = await service.quote({
      provider: CourierProvider.STEADFAST,
      codAmount: 500,
      address: 'Road 5, Mirpur, Dhaka',
    });
    expect(quote).toMatchObject({
      source: 'RATE_CARD',
      configured: true,
      zone: 'INSIDE_DHAKA',
      zoneGuessed: true,
      deliveryCharge: 60,
      codCharge: 5,
      totalCharge: 65,
      merchantReceives: 435,
    });
  });

  it('asks for rates when the Steadfast rate card is empty', async () => {
    const service = setup(CourierProvider.STEADFAST, null);
    const quote = await service.quote({
      provider: CourierProvider.STEADFAST,
      codAmount: 500,
      zone: 'OUTSIDE_DHAKA',
    });
    expect(quote).toMatchObject({ configured: false, totalCharge: null });
    expect(quote.message).toContain('Courier Settings');
  });

  it('asks Pathao for the price and adds the COD charge', async () => {
    const service = setup(CourierProvider.PATHAO, { storeId: 7 });
    service.fetcher = fakeFetch([
      { status: 200, body: { access_token: 'tok', expires_in: 3600 } },
      {
        status: 200,
        body: {
          data: {
            price: 70,
            discount: 0,
            promo_discount: 0,
            cod_enabled: 1,
            cod_percentage: 0.01,
            additional_charge: 0,
            final_price: 70,
          },
        },
      },
    ]);
    const quote = await service.quote({
      provider: CourierProvider.PATHAO,
      codAmount: 1000,
      cityId: 1,
      zoneId: 298,
    });
    expect(quote).toMatchObject({
      source: 'PRICE_PLAN',
      deliveryCharge: 70,
      codCharge: 10,
      totalCharge: 80,
      merchantReceives: 920,
    });
  });

  it('needs the Pathao city and zone', async () => {
    const service = setup(CourierProvider.PATHAO, { storeId: 7 });
    await expect(
      service.quote({ provider: CourierProvider.PATHAO, codAmount: 100 }),
    ).rejects.toThrow('city and zone');
  });
});

describe('ShipmentsService.cancel', () => {
  function setup(
    provider: CourierProvider,
    deliveryStatus: DeliveryStatus = DeliveryStatus.READY_TO_SHIP,
  ) {
    const shipment = {
      id: 'ship-1',
      orderId: 'order-1',
      provider,
      consignmentId: 'DL1212',
      isCancelled: false,
      order: { status: OrderStatus.PROCESSING, deliveryStatus },
    };
    const transaction = {
      shipment: { update: jest.fn().mockResolvedValue({}) },
      order: { update: jest.fn().mockResolvedValue({}) },
      orderStatusHistory: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      courierIntegration: { findUnique: jest.fn(), update: jest.fn() },
      shipment: {
        findUnique: jest.fn().mockResolvedValue(shipment),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          ...shipment,
          isCancelled: true,
        }),
      },
      $transaction: jest.fn((run: (tx: typeof transaction) => unknown) =>
        run(transaction),
      ),
    };
    const integrations = new CourierIntegrationsService(
      prisma as unknown as PrismaService,
      config,
    );
    prisma.courierIntegration.findUnique.mockResolvedValue(
      integrationRow(integrations, provider),
    );
    const updateStatus = jest.fn().mockResolvedValue({});
    const orders = {
      updateStatus,
      getById: jest.fn().mockResolvedValue({ id: 'order-1' }),
    } as unknown as OrderManagementService;
    const service = new ShipmentsService(
      prisma as unknown as PrismaService,
      integrations,
      orders,
    );
    return { service, integrations, transaction, updateStatus };
  }

  it('cancels a Pathao parcel through the API and can cancel the order', async () => {
    const { service, integrations, transaction, updateStatus } = setup(
      CourierProvider.PATHAO,
    );
    integrations.fetcher = fakeFetch([
      { status: 200, body: { access_token: 'tok', expires_in: 3600 } },
      { status: 200, body: { message: 'Order cancelled' } },
    ]);

    const result = await service.cancel('staff-1', 'ship-1', {
      reason: 'Customer changed mind',
      cancelOrder: true,
    });

    expect(result).toMatchObject({ viaApi: true, orderCancelled: true });
    expect(transaction.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          isCancelled: true,
          courierStatus: 'Cancelled',
        }) as unknown,
      }),
    );
    expect(transaction.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { trackingNo: null },
    });
    expect(updateStatus).toHaveBeenCalledWith(
      'staff-1',
      'order-1',
      expect.objectContaining({ status: OrderStatus.CANCELLED }),
    );
  });

  it('keeps the parcel when Pathao refuses the cancel', async () => {
    const { service, integrations, transaction } = setup(
      CourierProvider.PATHAO,
    );
    integrations.fetcher = fakeFetch([
      { status: 200, body: { access_token: 'tok', expires_in: 3600 } },
      { status: 422, body: { message: 'Order already picked' } },
    ]);
    await expect(service.cancel('staff-1', 'ship-1', {})).rejects.toThrow(
      'Pathao: Order already picked',
    );
    expect(transaction.shipment.update).not.toHaveBeenCalled();
  });

  it('skips the Pathao API when it was already cancelled in the panel', async () => {
    const { service, integrations } = setup(CourierProvider.PATHAO);
    integrations.fetcher = fakeFetch([]);
    const result = await service.cancel('staff-1', 'ship-1', {
      cancelledInPanel: true,
    });
    expect(result).toMatchObject({ viaApi: false });
    expect(integrations.fetcher).not.toHaveBeenCalled();
  });

  it('asks staff to cancel Steadfast parcels in the panel first', async () => {
    const { service, transaction, updateStatus } = setup(
      CourierProvider.STEADFAST,
    );
    await expect(service.cancel('staff-1', 'ship-1', {})).rejects.toThrow(
      'Steadfast has no cancel API',
    );

    const result = await service.cancel('staff-1', 'ship-1', {
      cancelledInPanel: true,
    });
    expect(result).toMatchObject({ viaApi: false, orderCancelled: false });
    expect(transaction.shipment.update).toHaveBeenCalledTimes(1);
    expect(updateStatus).not.toHaveBeenCalled();
  });

  it('refuses parcels that were already picked up', async () => {
    const { service } = setup(
      CourierProvider.PATHAO,
      DeliveryStatus.IN_TRANSIT,
    );
    await expect(service.cancel('staff-1', 'ship-1', {})).rejects.toThrow(
      'not been picked up',
    );
  });
});
