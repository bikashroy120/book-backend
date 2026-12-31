import { EventEmitter2 } from '@nestjs/event-emitter';
import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  DeliveryStatus,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  StockMovementType,
  UserStatus,
} from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { StockService } from '../stock/stock.service';
import { AddCounterPaymentDTO } from './dto/add-counter-payment.dto';
import { CreateCounterOrderDTO } from './dto/create-counter-order.dto';
import {
  calcCounterTotals,
  CounterOrdersService,
} from './counter-orders.service';

describe('CounterOrdersService', () => {
  function makeCreateService() {
    let orderCreateData: Prisma.OrderCreateArgs['data'] | undefined;
    let paymentCreateData: Prisma.PaymentCreateArgs['data'] | undefined;
    const createOrder = jest
      .fn()
      .mockImplementation((input: { data: Prisma.OrderCreateArgs['data'] }) => {
        orderCreateData = input.data;
        return Promise.resolve({ id: 'counter-order-1' });
      });
    const createPayment = jest
      .fn()
      .mockImplementation(
        (input: { data: Prisma.PaymentCreateArgs['data'] }) => {
          paymentCreateData = input.data;
          return Promise.resolve({ id: 'payment-1' });
        },
      );
    const transaction = {
      shop: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'shop-1',
          status: UserStatus.ACTIVE,
          commissionRate: new Prisma.Decimal(30),
        }),
      },
      book: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'book-1',
            title: 'Book title',
            price: new Prisma.Decimal(100),
            salePrice: new Prisma.Decimal(80),
            stock: 5,
          },
        ]),
      },
      order: {
        findMany: jest.fn().mockResolvedValue([]),
        create: createOrder,
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'counter-order-1',
          orderNo: 'CNT-20261127-001',
          status: OrderStatus.COMPLETED,
        }),
      },
      orderFulfillment: { create: jest.fn().mockResolvedValue({}) },
      orderStatusHistory: { create: jest.fn().mockResolvedValue({}) },
      payment: { create: createPayment },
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
      service: new CounterOrdersService(
        prisma,
        { applyMovement } as unknown as StockService,
        { emit } as unknown as EventEmitter2,
      ),
      transaction,
      applyMovement,
      emit,
      getOrderCreateData: () => orderCreateData,
      getPaymentCreateData: () => paymentCreateData,
    };
  }

  it('calculates commission and net total using Decimal arithmetic', () => {
    expect(
      calcCounterTotals(
        [
          { unitPrice: new Prisma.Decimal('99.99'), quantity: 2 },
          { unitPrice: new Prisma.Decimal('10.00'), quantity: 1 },
        ],
        new Prisma.Decimal(35),
      ),
    ).toEqual({
      subtotal: new Prisma.Decimal('209.98'),
      commissionAmount: new Prisma.Decimal('73.49'),
      discountAmount: new Prisma.Decimal(0),
      total: new Prisma.Decimal('136.49'),
    });
  });

  it('applies per-book commission, item discount and extra discount', () => {
    expect(
      calcCounterTotals(
        [
          {
            unitPrice: new Prisma.Decimal(100),
            quantity: 1,
            commissionRate: new Prisma.Decimal(40),
            discount: new Prisma.Decimal(9),
          },
          { unitPrice: new Prisma.Decimal(100), quantity: 1 },
        ],
        new Prisma.Decimal(50),
        new Prisma.Decimal(1),
      ),
    ).toEqual({
      subtotal: new Prisma.Decimal(200),
      commissionAmount: new Prisma.Decimal(90),
      discountAmount: new Prisma.Decimal(10),
      total: new Prisma.Decimal(100),
    });
  });

  it('rejects a discount larger than the bill', () => {
    expect(() =>
      calcCounterTotals(
        [{ unitPrice: new Prisma.Decimal(100), quantity: 1 }],
        new Prisma.Decimal(50),
        new Prisma.Decimal(51),
      ),
    ).toThrow(BadRequestException);
  });

  it('bills the cover price and stays paid when a 1 taka extra discount is given', async () => {
    const { service, transaction, getOrderCreateData } = makeCreateService();
    transaction.book.findMany.mockResolvedValue([
      {
        id: 'book-1',
        title: 'Book title',
        price: new Prisma.Decimal(101),
        salePrice: new Prisma.Decimal(80),
        stock: 5,
      },
    ]);

    await service.create('staff-1', {
      shopId: 'shop-1',
      items: [{ bookId: 'book-1', quantity: 1 }],
      commissionRate: 0,
      discountAmount: 1,
      expectedTotal: 100,
      payments: [{ amount: 100, method: PaymentMethod.CASH }],
      paymentMethod: PaymentMethod.CASH,
    });

    expect(getOrderCreateData()).toMatchObject({
      subtotal: new Prisma.Decimal(101),
      discountAmount: new Prisma.Decimal(1),
      total: new Prisma.Decimal(100),
      paidAmount: new Prisma.Decimal(100),
      dueAmount: new Prisma.Decimal(0),
      paymentStatus: PaymentStatus.PAID,
    });
  });

  it('puts money above the new bill towards the oldest dues of the shop', async () => {
    const { service, transaction, getOrderCreateData } = makeCreateService();
    transaction.order.findMany.mockImplementation(
      (args: { where: { shopId?: string } }) =>
        Promise.resolve(
          args.where.shopId
            ? [
                {
                  id: 'old-1',
                  paidAmount: new Prisma.Decimal(0),
                  dueAmount: new Prisma.Decimal(30),
                },
                {
                  id: 'old-2',
                  paidAmount: new Prisma.Decimal(10),
                  dueAmount: new Prisma.Decimal(50),
                },
              ]
            : [],
        ),
    );

    await service.create('staff-1', {
      shopId: 'shop-1',
      items: [{ bookId: 'book-1', quantity: 2 }],
      commissionRate: 30,
      payments: [
        { amount: 150, method: PaymentMethod.CASH },
        { amount: 40, method: PaymentMethod.BKASH, transactionId: 'TX-1' },
      ],
      paymentMethod: PaymentMethod.CASH,
    });

    expect(getOrderCreateData()).toMatchObject({
      total: new Prisma.Decimal(140),
      paidAmount: new Prisma.Decimal(140),
      dueAmount: new Prisma.Decimal(0),
      paymentStatus: PaymentStatus.PAID,
    });
    const settled = transaction.order.updateMany.mock.calls.map(
      ([args]: [{ where: { id: string }; data: unknown }]) => [
        args.where.id,
        args.data,
      ],
    );
    expect(settled).toEqual([
      [
        'old-1',
        {
          paidAmount: { increment: new Prisma.Decimal(30) },
          dueAmount: { decrement: new Prisma.Decimal(30) },
          paymentStatus: PaymentStatus.PAID,
        },
      ],
      [
        'old-2',
        {
          paidAmount: { increment: new Prisma.Decimal(20) },
          dueAmount: { decrement: new Prisma.Decimal(20) },
          paymentStatus: PaymentStatus.PARTIAL,
        },
      ],
    ]);
    const payments = transaction.payment.create.mock.calls.map(
      ([args]: [
        { data: { orderId: string; amount: Prisma.Decimal; method: string } },
      ]) => [args.data.orderId, args.data.amount.toNumber(), args.data.method],
    );
    expect(payments).toEqual([
      ['counter-order-1', 140, PaymentMethod.CASH],
      ['old-1', 10, PaymentMethod.CASH],
      ['old-1', 20, PaymentMethod.BKASH],
      ['old-2', 20, PaymentMethod.BKASH],
    ]);
  });

  it('does not create the order when the shown bill differs from the server bill', async () => {
    const { service, transaction } = makeCreateService();
    await expect(
      service.create('staff-1', {
        shopId: 'shop-1',
        items: [{ bookId: 'book-1', quantity: 2 }],
        commissionRate: 30,
        expectedTotal: 139,
        payments: [],
        paymentMethod: PaymentMethod.CASH,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(transaction.order.create).not.toHaveBeenCalled();
  });

  it('creates a completed counter order, records payment, decrements stock, and emits', async () => {
    const {
      service,
      transaction,
      applyMovement,
      emit,
      getOrderCreateData,
      getPaymentCreateData,
    } = makeCreateService();
    const input: CreateCounterOrderDTO = {
      shopId: 'shop-1',
      repName: 'Sales rep',
      items: [{ bookId: 'book-1', quantity: 2 }],
      commissionRate: 30,
      paidAmount: 20,
      paymentMethod: PaymentMethod.CASH,
      note: 'Memo note',
    };

    await expect(service.create('staff-1', input)).resolves.toMatchObject({
      id: 'counter-order-1',
    });

    const orderData = getOrderCreateData();
    expect(orderData?.orderNo).toMatch(/^CNT-\d{8}-001$/);
    expect(orderData).toMatchObject({
      channel: 'COUNTER',
      shopId: 'shop-1',
      staffId: 'staff-1',
      status: OrderStatus.COMPLETED,
      deliveryStatus: DeliveryStatus.COUNTER_HANDOVER,
      paymentStatus: PaymentStatus.PARTIAL,
      commissionRate: new Prisma.Decimal(30),
      subtotal: new Prisma.Decimal(200),
      commissionAmount: new Prisma.Decimal(60),
      total: new Prisma.Decimal(140),
      paidAmount: new Prisma.Decimal(20),
      dueAmount: new Prisma.Decimal(120),
    });
    expect(transaction.orderFulfillment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'counter-order-1',
        orderItems: {
          create: [
            expect.objectContaining({
              titleSnapshot: 'Book title',
              unitPrice: new Prisma.Decimal(100),
              quantity: 2,
              lineTotal: new Prisma.Decimal(200),
            }),
          ],
        },
      }) as unknown,
    });
    expect(getPaymentCreateData()).toMatchObject({
      amount: new Prisma.Decimal(20),
      method: PaymentMethod.CASH,
    });
    expect(applyMovement).toHaveBeenCalledWith(
      transaction,
      expect.objectContaining({
        bookId: 'book-1',
        type: StockMovementType.SALE,
        quantity: 2,
        orderId: 'counter-order-1',
        userId: 'staff-1',
      }),
    );
    expect(transaction.orderStatusHistory.create).toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith('order.completed', {
      orderId: 'counter-order-1',
    });
  });

  it('rejects initial payment above the calculated total', async () => {
    const { service, transaction, applyMovement } = makeCreateService();

    await expect(
      service.create('staff-1', {
        shopId: 'shop-1',
        items: [{ bookId: 'book-1', quantity: 2 }],
        commissionRate: 30,
        paidAmount: 141,
        paymentMethod: PaymentMethod.CASH,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction.order.create).not.toHaveBeenCalled();
    expect(applyMovement).not.toHaveBeenCalled();
  });

  it('collects an additional payment and recomputes payment status', async () => {
    let paymentData: Prisma.PaymentCreateArgs['data'] | undefined;
    const createPayment = jest
      .fn()
      .mockImplementation(
        (input: { data: Prisma.PaymentCreateArgs['data'] }) => {
          paymentData = input.data;
          return Promise.resolve({ id: 'payment-2' });
        },
      );
    const transaction = {
      order: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'counter-order-1',
          paidAmount: new Prisma.Decimal(20),
          dueAmount: new Prisma.Decimal(80),
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          paidAmount: new Prisma.Decimal(50),
          dueAmount: new Prisma.Decimal(50),
        }),
        update: jest.fn().mockResolvedValue({
          id: 'counter-order-1',
          paymentStatus: PaymentStatus.PARTIAL,
        }),
      },
      payment: { create: createPayment },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    } as unknown as PrismaService;
    const service = new CounterOrdersService(
      prisma,
      {} as StockService,
      {} as EventEmitter2,
    );
    const input: AddCounterPaymentDTO = {
      amount: 30,
      method: PaymentMethod.BKASH,
      transactionId: 'TX-123',
    };

    const result = await service.collectPayment(
      'staff-1',
      'counter-order-1',
      input,
    );

    expect(transaction.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'counter-order-1',
          channel: 'COUNTER',
          dueAmount: { gte: new Prisma.Decimal(30) },
        },
        data: {
          paidAmount: { increment: new Prisma.Decimal(30) },
          dueAmount: { decrement: new Prisma.Decimal(30) },
        },
      }),
    );
    expect(paymentData).toMatchObject({
      amount: new Prisma.Decimal(30),
      method: PaymentMethod.BKASH,
      transactionId: 'TX-123',
    });
    expect(result.order.paymentStatus).toBe(PaymentStatus.PARTIAL);
  });

  it('rejects payments larger than the current due', async () => {
    const transaction = {
      order: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'counter-order-1',
          paidAmount: new Prisma.Decimal(20),
          dueAmount: new Prisma.Decimal(10),
        }),
        updateMany: jest.fn(),
      },
      payment: { create: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    } as unknown as PrismaService;
    const service = new CounterOrdersService(
      prisma,
      {} as StockService,
      {} as EventEmitter2,
    );

    await expect(
      service.collectPayment('staff-1', 'counter-order-1', {
        amount: 20,
        method: PaymentMethod.CASH,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction.order.updateMany).not.toHaveBeenCalled();
    expect(transaction.payment.create).not.toHaveBeenCalled();
  });
});
