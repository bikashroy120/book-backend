import { BadRequestException, ConflictException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  DeliveryStatus,
  FulfillmentStatus,
  FulfillmentType,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  StockMovementType,
} from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { StockService } from '../stock/stock.service';
import { OrderManagementService } from './order-management.service';

describe('OrderManagementService status transitions', () => {
  function makeService(
    current: Record<string, unknown>,
    updated: Record<string, unknown> = {},
  ) {
    let orderUpdateArgs: Prisma.OrderUpdateManyArgs | undefined;
    const transaction = {
      order: {
        findUnique: jest.fn().mockResolvedValue(current),
        updateMany: jest
          .fn()
          .mockImplementation((args: Prisma.OrderUpdateManyArgs) => {
            orderUpdateArgs = args;
            return Promise.resolve({ count: 1 });
          }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(updated),
      },
      payment: { create: jest.fn().mockResolvedValue({ id: 'payment-1' }) },
      orderStatusHistory: {
        create: jest.fn().mockResolvedValue({ id: 'history-1' }),
      },
      orderFulfillment: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    } as unknown as PrismaService;
    const applyMovement = jest.fn().mockResolvedValue({});
    const emit = jest.fn();
    return {
      service: new OrderManagementService(
        prisma,
        { applyMovement } as unknown as StockService,
        { emit } as unknown as EventEmitter2,
      ),
      transaction,
      applyMovement,
      emit,
      getOrderUpdateArgs: () => orderUpdateArgs,
    };
  }

  it('rejects completing an order without a delivered transition', async () => {
    const { service, transaction } = makeService({
      id: 'order-1',
      status: OrderStatus.PROCESSING,
      deliveryStatus: DeliveryStatus.IN_TRANSIT,
      paymentMethod: PaymentMethod.COD,
      paidAmount: new Prisma.Decimal(0),
      dueAmount: new Prisma.Decimal(100),
      orderItems: [],
    });

    await expect(
      service.updateStatus('staff-1', 'order-1', {
        status: OrderStatus.COMPLETED,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction.order.updateMany).not.toHaveBeenCalled();
  });

  it('settles COD on delivery and emits completion after the transaction', async () => {
    const { service, transaction, emit, getOrderUpdateArgs } = makeService(
      {
        id: 'order-1',
        orderNo: 'ORD-1',
        status: OrderStatus.PROCESSING,
        deliveryStatus: DeliveryStatus.IN_TRANSIT,
        paymentMethod: PaymentMethod.COD,
        paymentStatus: PaymentStatus.UNPAID,
        paidAmount: new Prisma.Decimal(0),
        dueAmount: new Prisma.Decimal('120.50'),
        total: new Prisma.Decimal('120.50'),
        cancelledAt: null,
        orderItems: [],
      },
      { id: 'order-1', status: OrderStatus.COMPLETED },
    );

    await expect(
      service.updateStatus('staff-1', 'order-1', {
        deliveryStatus: DeliveryStatus.DELIVERED,
      }),
    ).resolves.toMatchObject({ status: OrderStatus.COMPLETED });
    expect(transaction.payment.create).toHaveBeenCalledWith({
      data: {
        orderId: 'order-1',
        amount: new Prisma.Decimal('120.50'),
        method: PaymentMethod.COD,
        receivedById: 'staff-1',
      },
    });
    expect(getOrderUpdateArgs()?.data).toMatchObject({
      status: OrderStatus.COMPLETED,
      deliveryStatus: DeliveryStatus.DELIVERED,
      paymentStatus: PaymentStatus.PAID,
    });
    expect(emit).toHaveBeenCalledWith('order.completed', {
      orderId: 'order-1',
    });
  });

  describe('OrderManagementService pre-order fulfillment', () => {
    function makeReadyService(
      releaseDate: Date,
      orderStatus = OrderStatus.PENDING,
      claimCount = 1,
    ) {
      const fulfillmentClaim = jest
        .fn()
        .mockResolvedValue({ count: claimCount });
      const bookUpdate = jest.fn().mockResolvedValue({});
      const transaction = {
        orderFulfillment: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'fulfillment-1',
            orderId: 'order-1',
            type: FulfillmentType.PRE_ORDER,
            status: FulfillmentStatus.WAITING_FOR_STOCK,
            releaseDate,
            order: { status: orderStatus },
            orderItems: [{ bookId: 'book-1', quantity: 2 }],
          }),
          updateMany: fulfillmentClaim,
        },
        book: {
          findUniqueOrThrow: jest.fn().mockResolvedValue({
            stock: 3,
            alertLimit: 5,
          }),
          update: bookUpdate,
        },
        order: {
          findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'order-1' }),
        },
      };
      const prisma = {
        $transaction: jest.fn(
          (callback: (tx: typeof transaction) => Promise<unknown>) =>
            callback(transaction),
        ),
      } as unknown as PrismaService;
      const applyMovement = jest.fn().mockResolvedValue({});
      return {
        service: new OrderManagementService(
          prisma,
          { applyMovement } as unknown as StockService,
          {} as EventEmitter2,
        ),
        transaction,
        applyMovement,
        fulfillmentClaim,
        bookUpdate,
      };
    }

    it('reserves released pre-order stock before making its parcel ready', async () => {
      const {
        service,
        transaction,
        applyMovement,
        fulfillmentClaim,
        bookUpdate,
      } = makeReadyService(new Date(Date.now() - 60_000));

      await service.readyPreOrderFulfillment(
        'staff-1',
        'order-1',
        'fulfillment-1',
      );

      expect(applyMovement).toHaveBeenCalledWith(
        transaction,
        expect.objectContaining({
          bookId: 'book-1',
          type: StockMovementType.SALE,
          quantity: 2,
          orderId: 'order-1',
          userId: 'staff-1',
        }),
      );
      expect(bookUpdate).toHaveBeenCalledWith({
        where: { id: 'book-1' },
        data: { availability: 'LOW_STOCK', preOrderReleaseDate: null },
      });
      expect(fulfillmentClaim).toHaveBeenCalledWith({
        where: {
          id: 'fulfillment-1',
          orderId: 'order-1',
          type: FulfillmentType.PRE_ORDER,
          status: FulfillmentStatus.WAITING_FOR_STOCK,
        },
        data: {
          status: FulfillmentStatus.READY_TO_SHIP,
          stockReserved: true,
        },
      });
    });

    it('does not reserve stock before the advertised release date', async () => {
      const { service, applyMovement } = makeReadyService(
        new Date(Date.now() + 60_000),
      );

      await expect(
        service.readyPreOrderFulfillment('staff-1', 'order-1', 'fulfillment-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(applyMovement).not.toHaveBeenCalled();
    });

    it.each([OrderStatus.COMPLETED, OrderStatus.RETURNED])(
      'does not release pre-order stock for a %s order',
      async (orderStatus) => {
        const { service, applyMovement, fulfillmentClaim } = makeReadyService(
          new Date(Date.now() - 60_000),
          orderStatus,
        );

        await expect(
          service.readyPreOrderFulfillment(
            'staff-1',
            'order-1',
            'fulfillment-1',
          ),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(fulfillmentClaim).not.toHaveBeenCalled();
        expect(applyMovement).not.toHaveBeenCalled();
      },
    );

    it('does not reserve stock if another request claimed the fulfillment first', async () => {
      const { service, applyMovement } = makeReadyService(
        new Date(Date.now() - 60_000),
        OrderStatus.PENDING,
        0,
      );

      await expect(
        service.readyPreOrderFulfillment('staff-1', 'order-1', 'fulfillment-1'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(applyMovement).not.toHaveBeenCalled();
    });

    it('re-queues a failed fulfillment and clears the order-level failed status', async () => {
      const orderResult = { id: 'order-1' };
      const fulfillmentClaim = jest.fn().mockResolvedValue({ count: 1 });
      const orderUpdate = jest.fn().mockResolvedValue({ count: 1 });
      const historyCreate = jest.fn().mockResolvedValue({});
      const transaction = {
        orderFulfillment: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'fulfillment-1',
            status: FulfillmentStatus.FAILED,
            stockReserved: true,
            order: {
              status: OrderStatus.PROCESSING,
              deliveryStatus: DeliveryStatus.FAILED,
            },
          }),
          updateMany: fulfillmentClaim,
        },
        order: {
          updateMany: orderUpdate,
          findUniqueOrThrow: jest.fn().mockResolvedValue(orderResult),
        },
        orderStatusHistory: { create: historyCreate },
      };
      const prisma = {
        $transaction: jest.fn(
          (callback: (tx: typeof transaction) => Promise<unknown>) =>
            callback(transaction),
        ),
      } as unknown as PrismaService;
      const service = new OrderManagementService(
        prisma,
        {} as StockService,
        {} as EventEmitter2,
      );

      await expect(
        service.retryFailedFulfillment(
          'staff-1',
          'order-1',
          'fulfillment-1',
        ),
      ).resolves.toBe(orderResult);
      expect(fulfillmentClaim).toHaveBeenCalledWith({
        where: {
          id: 'fulfillment-1',
          orderId: 'order-1',
          status: FulfillmentStatus.FAILED,
          stockReserved: true,
        },
        data: { status: FulfillmentStatus.READY_TO_SHIP },
      });
      expect(orderUpdate).toHaveBeenCalledWith({
        where: {
          id: 'order-1',
          status: OrderStatus.PROCESSING,
          deliveryStatus: DeliveryStatus.FAILED,
        },
        data: {
          status: OrderStatus.PROCESSING,
          deliveryStatus: DeliveryStatus.READY_TO_SHIP,
        },
      });
      expect(historyCreate).toHaveBeenCalled();
    });
  });

  it('restores stock and emits reversal when a completed order is returned', async () => {
    const { service, applyMovement, emit } = makeService(
      {
        id: 'order-1',
        orderNo: 'ORD-1',
        status: OrderStatus.COMPLETED,
        deliveryStatus: DeliveryStatus.DELIVERED,
        paymentMethod: PaymentMethod.COD,
        paymentStatus: PaymentStatus.PAID,
        paidAmount: new Prisma.Decimal(50),
        dueAmount: new Prisma.Decimal(0),
        total: new Prisma.Decimal(50),
        cancelledAt: null,
        orderItems: [
          {
            bookId: 'book-1',
            quantity: 2,
            fulfillment: { stockReserved: true },
          },
        ],
      },
      { id: 'order-1', status: OrderStatus.RETURNED },
    );

    await service.updateStatus('staff-1', 'order-1', {
      deliveryStatus: DeliveryStatus.RETURNED,
    });

    expect(applyMovement).toHaveBeenCalledWith(expect.anything(), {
      bookId: 'book-1',
      type: StockMovementType.RETURN,
      quantity: 2,
      orderId: 'order-1',
      userId: 'staff-1',
      note: 'Order returned',
    });
    expect(emit).toHaveBeenCalledWith('order.reversed', {
      orderId: 'order-1',
    });
  });
});
