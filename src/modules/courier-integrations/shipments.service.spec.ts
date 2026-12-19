import { ConfigService } from '@nestjs/config';
import {
  CourierIntegration,
  CourierProvider,
  DeliveryStatus,
  FulfillmentStatus,
  FulfillmentType,
  OrderStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { OrderManagementService } from '../order-management/order-management.service';
import { CourierIntegrationsService } from './courier-integrations.service';
import { ShipmentsService } from './shipments.service';

const config = {
  get: () => undefined,
  getOrThrow: () => 'test-access-token-secret-value',
} as unknown as ConfigService;

function integrationRow(
  service: CourierIntegrationsService,
  overrides: Partial<CourierIntegration> = {},
): CourierIntegration {
  const box = (
    service as unknown as {
      box: { encryptJson(value: unknown): string };
    }
  ).box;
  return {
    provider: CourierProvider.STEADFAST,
    isActive: true,
    sandbox: false,
    credentials: box.encryptJson({ apiKey: 'key1234', secretKey: 'secret' }),
    settings: null,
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
    ...overrides,
  };
}

describe('CourierIntegrationsService', () => {
  it('masks secrets, keeps blank secrets and blocks incomplete activation', async () => {
    let stored: CourierIntegration | null = null;
    const prisma = {
      courierIntegration: {
        findUnique: jest.fn(() => Promise.resolve(stored)),
        upsert: jest.fn(
          ({ create }: { create: Partial<CourierIntegration> }) => {
            stored = {
              ...(stored ?? {}),
              ...create,
              updatedAt: new Date(),
            } as CourierIntegration;
            return Promise.resolve(stored);
          },
        ),
      },
    } as unknown as PrismaService;
    const service = new CourierIntegrationsService(prisma, config);

    await expect(
      service.update(
        CourierProvider.STEADFAST,
        { isActive: true, credentials: { apiKey: 'key1234' } },
        'admin',
      ),
    ).rejects.toThrow('Add all Steadfast credentials before activating it');

    const view = await service.update(
      CourierProvider.STEADFAST,
      { isActive: true, credentials: { apiKey: 'key1234', secretKey: 'shh' } },
      'admin',
    );
    expect(view.configured).toBe(true);
    expect(JSON.stringify(view)).not.toContain('shh');
    expect(view.credentials).toEqual([
      { key: 'apiKey', secret: false, isSet: true, hint: '••••1234' },
      { key: 'secretKey', secret: true, isSet: true, hint: '••••••••' },
    ]);
    expect(stored!.credentials).not.toContain('key1234');

    // A blank secret keeps the saved one.
    const again = await service.update(
      CourierProvider.STEADFAST,
      { credentials: { apiKey: 'newkey99', secretKey: '' } },
      'admin',
    );
    expect(again.credentials[1].isSet).toBe(true);

    await expect(
      service.update(
        CourierProvider.STEADFAST,
        { credentials: { clientId: 'x' } },
        'admin',
      ),
    ).rejects.toThrow('clientId is not used by Steadfast');
  });
});

describe('ShipmentsService', () => {
  function setup(order: {
    status: OrderStatus;
    deliveryStatus: DeliveryStatus;
    shipments?: {
      id: string;
      isCancelled: boolean;
      consignmentId: string;
      provider?: CourierProvider;
      courierStatus?: string | null;
    }[];
  }) {
    const orderState = { ...order };
    const shipmentRow = {
      id: 'ship-1',
      orderId: 'order-1',
      fulfillmentId: 'fulfillment-1',
      provider: CourierProvider.STEADFAST,
      merchantRef: 'ORD-100',
      consignmentId: '1424107',
      trackingCode: '15BAEB8A',
      courierStatus: 'in_review',
      codAmount: new Prisma.Decimal(450),
      isCancelled: false,
      fulfillment: {
        id: 'fulfillment-1',
        type: FulfillmentType.STANDARD,
        status: FulfillmentStatus.READY_TO_SHIP,
        releaseDate: null,
      },
      order: { orderNo: 'ORD-100', ...orderState },
    };
    const transaction = {
      courier: { upsert: jest.fn().mockResolvedValue({ id: 'courier-1' }) },
      order: { update: jest.fn().mockResolvedValue({}) },
      shipment: { create: jest.fn().mockResolvedValue(shipmentRow) },
    };
    const prisma = {
      courierIntegration: { findUnique: jest.fn() },
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'order-1',
          orderNo: 'ORD-100',
          status: order.status,
          deliveryStatus: order.deliveryStatus,
          paymentMethod: 'COD',
          total: new Prisma.Decimal(450),
          dueAmount: new Prisma.Decimal(450),
          fulfillments: [
            {
              id: 'fulfillment-1',
              type: FulfillmentType.STANDARD,
              status: FulfillmentStatus.READY_TO_SHIP,
              releaseDate: null,
              deliveryCharge: new Prisma.Decimal(60),
              stockReserved: true,
              orderItems: [
                {
                  quantity: 2,
                  titleSnapshot: 'Book title',
                  lineTotal: new Prisma.Decimal(390),
                },
              ],
              shipments: order.shipments ?? [],
            },
          ],
          orderItems: [{ quantity: 2 }],
          shipments: order.shipments ?? [],
        }),
        findUniqueOrThrow: jest.fn(() => Promise.resolve(orderState)),
      },
      shipment: {
        findUnique: jest.fn().mockResolvedValue(shipmentRow),
        findUniqueOrThrow: jest.fn().mockResolvedValue(shipmentRow),
        update: jest.fn().mockResolvedValue(shipmentRow),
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
      integrationRow(integrations),
    );
    const updateStatus = jest.fn(
      (
        _user: string,
        _order: string,
        input: { status?: OrderStatus; deliveryStatus?: DeliveryStatus },
      ) => {
        if (input.status) orderState.status = input.status;
        if (input.deliveryStatus) {
          orderState.deliveryStatus = input.deliveryStatus;
          if (input.deliveryStatus === DeliveryStatus.DELIVERED) {
            orderState.status = OrderStatus.COMPLETED;
          }
        }
        return Promise.resolve({ ...orderState });
      },
    );
    const updateFulfillmentProgress = jest.fn().mockResolvedValue({});
    const orders = {
      updateStatus,
      updateFulfillmentProgress,
      getById: jest.fn().mockResolvedValue({ id: 'order-1' }),
    } as unknown as OrderManagementService;
    const service = new ShipmentsService(
      prisma as unknown as PrismaService,
      integrations,
      orders,
    );
    return {
      service,
      integrations,
      prisma,
      transaction,
      updateStatus,
      updateFulfillmentProgress,
    };
  }

  const input = {
    orderId: 'order-1',
    provider: CourierProvider.STEADFAST,
    recipientName: 'Rahim',
    recipientPhone: '01711111111',
    recipientAddress: 'House 1, Road 2, Dhanmondi, Dhaka',
    codAmount: 450,
  };

  it('books a parcel, records it and marks the order ready to ship', async () => {
    const { service, integrations, transaction, updateStatus } = setup({
      status: OrderStatus.NEW,
      deliveryStatus: DeliveryStatus.NOT_DISPATCHED,
    });
    const createOrder = jest.fn().mockResolvedValue({
      consignmentId: '1424107',
      trackingCode: '15BAEB8A',
      status: 'in_review',
    });
    jest
      .spyOn(integrations, 'steadfast')
      .mockResolvedValue({ createOrder } as never);

    const result = await service.create('staff-1', input);

    expect(createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ invoice: 'ORD-100', codAmount: 450 }),
    );
    expect(transaction.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { courierId: 'courier-1', trackingNo: '15BAEB8A' },
    });
    expect(transaction.shipment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          consignmentId: '1424107',
          codAmount: new Prisma.Decimal(450),
        }) as unknown,
      }),
    );
    expect(updateStatus).toHaveBeenCalledWith('staff-1', 'order-1', {
      status: OrderStatus.PROCESSING,
      deliveryStatus: DeliveryStatus.READY_TO_SHIP,
      note: 'Booked with Steadfast (consignment 1424107)',
    });
    expect(result.shipment.trackingUrl).toBe(
      'https://steadfast.com.bd/t/15BAEB8A',
    );
  });

  it('refuses a second parcel for the same fulfillment group', async () => {
    const { service } = setup({
      status: OrderStatus.PROCESSING,
      deliveryStatus: DeliveryStatus.READY_TO_SHIP,
      shipments: [{ id: 's', isCancelled: false, consignmentId: '99' }],
    });
    await expect(service.create('staff-1', input)).rejects.toThrow(
      'This fulfillment already has a parcel (consignment 99)',
    );
  });

  it('allows rebooking a fulfillment after the prior courier parcel failed', async () => {
    const { service, integrations } = setup({
      status: OrderStatus.PROCESSING,
      deliveryStatus: DeliveryStatus.READY_TO_SHIP,
      shipments: [
        {
          id: 's',
          provider: CourierProvider.STEADFAST,
          isCancelled: false,
          consignmentId: '99',
          courierStatus: 'cancelled',
        },
      ],
    });
    const createOrder = jest.fn().mockResolvedValue({
      consignmentId: '1424108',
      trackingCode: '15BAEB8B',
      status: 'in_review',
    });
    jest
      .spyOn(integrations, 'steadfast')
      .mockResolvedValue({ createOrder } as never);

    await service.create('staff-1', input);

    expect(createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ invoice: 'ORD-100-2', codAmount: 450 }),
    );
  });

  it('refuses closed orders', async () => {
    const { service } = setup({
      status: OrderStatus.CANCELLED,
      deliveryStatus: DeliveryStatus.NOT_DISPATCHED,
    });
    await expect(service.create('staff-1', input)).rejects.toThrow(
      'A cancelled order cannot be sent to a courier',
    );
  });

  it('applies delivered status to the selected fulfillment', async () => {
    const { service, integrations, updateFulfillmentProgress } = setup({
      status: OrderStatus.PROCESSING,
      deliveryStatus: DeliveryStatus.READY_TO_SHIP,
    });
    jest.spyOn(integrations, 'steadfast').mockResolvedValue({
      getStatus: jest.fn().mockResolvedValue('delivered'),
    } as never);

    const result = await service.sync('staff-1', 'ship-1');

    expect(result.applied).toEqual([DeliveryStatus.DELIVERED]);
    expect(updateFulfillmentProgress).toHaveBeenLastCalledWith(
      'staff-1',
      'order-1',
      'fulfillment-1',
      DeliveryStatus.DELIVERED,
      'Steadfast: delivered',
      450,
    );
  });

  it('records but does not apply ambiguous statuses', async () => {
    const { service, integrations, updateFulfillmentProgress, prisma } = setup({
      status: OrderStatus.PROCESSING,
      deliveryStatus: DeliveryStatus.IN_TRANSIT,
    });
    jest.spyOn(integrations, 'steadfast').mockResolvedValue({
      getStatus: jest.fn().mockResolvedValue('partial_delivered'),
    } as never);

    const result = await service.sync('staff-1', 'ship-1');

    expect(result.applied).toEqual([]);
    expect(updateFulfillmentProgress).not.toHaveBeenCalled();
    expect(prisma.shipment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          courierStatus: 'partial_delivered',
        }) as unknown,
      }),
    );
  });
});
