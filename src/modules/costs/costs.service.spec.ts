import { BadRequestException } from '@nestjs/common';
import {
  CostCategory,
  Prisma,
  ProductionCostType,
  UserRole,
} from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PrismaService } from '../../core/database/prisma.service';
import { CostsService } from './costs.service';
import { CreateBookCostBreakdownDTO } from './dto/create-book-cost-breakdown.dto';
import { CreateBookCostDTO } from './dto/create-book-cost.dto';

describe('CostsService', () => {
  it('summarizes monthly costs using Decimal values and compares to prior month', async () => {
    const groupBy = jest.fn().mockResolvedValue([
      {
        category: CostCategory.BOOK_PRODUCTION,
        _sum: { amount: new Prisma.Decimal('100.00') },
      },
      {
        category: CostCategory.AUTHOR_COMMISSION,
        _sum: { amount: new Prisma.Decimal('50.00') },
      },
      {
        category: CostCategory.EMPLOYEE_SALARY,
        _sum: { amount: new Prisma.Decimal('20.00') },
      },
      {
        category: CostCategory.MARKETING,
        _sum: { amount: new Prisma.Decimal('30.00') },
      },
    ]);
    const prisma = {
      costEntry: {
        groupBy,
        aggregate: jest.fn().mockResolvedValue({
          _sum: { amount: new Prisma.Decimal('100.00') },
        }),
      },
    } as unknown as PrismaService;
    const service = new CostsService(prisma);

    await expect(service.getSummary({ month: '2026-11' })).resolves.toEqual({
      bookProduction: new Prisma.Decimal('100.00'),
      authorCommission: new Prisma.Decimal('50.00'),
      employeeSalary: new Prisma.Decimal('20.00'),
      marketing: new Prisma.Decimal('30.00'),
      grandTotal: new Prisma.Decimal('200.00'),
      changePercentVsPreviousMonth: 100,
    });

    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          date: {
            gte: new Date('2026-11-01T00:00:00.000Z'),
            lt: new Date('2026-12-01T00:00:00.000Z'),
          },
        },
      }),
    );
  });

  it('groups book production entries and returns the month-wide total', async () => {
    const book = {
      id: 'book-1',
      title: 'Book One',
      sku: 'HP-0001',
      coverImageUrl: 'https://example.test/cover.jpg',
    };
    const prisma = {
      costEntry: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'cost-1',
            productionType: ProductionCostType.PRINTING,
            title: null,
            amount: new Prisma.Decimal('10.00'),
            date: new Date('2026-11-10T00:00:00.000Z'),
            note: null,
            createdAt: new Date('2026-11-10T00:00:00.000Z'),
            bookId: 'book-1',
            book,
          },
          {
            id: 'cost-2',
            productionType: ProductionCostType.PAPER,
            title: null,
            amount: new Prisma.Decimal('20.75'),
            date: new Date('2026-11-11T00:00:00.000Z'),
            note: 'Paper order',
            createdAt: new Date('2026-11-11T00:00:00.000Z'),
            bookId: 'book-1',
            book,
          },
        ]),
        aggregate: jest.fn().mockResolvedValue({
          _sum: { amount: new Prisma.Decimal('200.00') },
        }),
      },
    } as unknown as PrismaService;
    const service = new CostsService(prisma);

    const result = await service.getBookCosts({ month: '2026-11' });

    expect(result.monthTotal).toEqual(new Prisma.Decimal('200.00'));
    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({
      book,
      total: new Prisma.Decimal('30.75'),
      byType: {
        [ProductionCostType.PRINTING]: new Prisma.Decimal('10.00'),
        [ProductionCostType.PAPER]: new Prisma.Decimal('20.75'),
      },
      entries: [{ id: 'cost-1' }, { id: 'cost-2' }],
    });
  });

  describe('book production costs', () => {
    type CreateArgs = { data: Record<string, unknown> };
    const setup = (book: { id: string } | null = { id: 'book-1' }) => {
      const create = jest.fn((args: CreateArgs) => Promise.resolve(args.data));
      const $transaction = jest.fn((queries: Promise<unknown>[]) =>
        Promise.all(queries),
      );
      const service = new CostsService({
        book: { findUnique: jest.fn().mockResolvedValue(book) },
        costEntry: { create },
        $transaction,
      } as unknown as PrismaService);
      return { service, create, $transaction };
    };
    const base = { bookId: 'book-1', date: '2026-12-31' };

    it.each([undefined, '', null])(
      'saves one full cost when productionType is %p',
      async (productionType) => {
        const input = plainToInstance(CreateBookCostDTO, {
          ...base,
          amount: 50000,
          productionType,
        });
        expect(await validate(input)).toHaveLength(0);
        const { service, create } = setup();
        await service.createBookCost('admin-1', input);
        expect(create.mock.calls[0][0].data).toMatchObject({
          productionType: ProductionCostType.FULL,
          amount: new Prisma.Decimal(50000),
        });
      },
    );

    it('keeps a chosen type and rejects an unknown one', async () => {
      const input = plainToInstance(CreateBookCostDTO, {
        ...base,
        amount: 10,
        productionType: 'PAPER',
      });
      const { service, create } = setup();
      await service.createBookCost('admin-1', input);
      expect(create.mock.calls[0][0].data.productionType).toBe('PAPER');

      const bad = plainToInstance(CreateBookCostDTO, {
        ...base,
        amount: 10,
        productionType: 'INK',
      });
      expect(await validate(bad)).toHaveLength(1);
    });

    it('saves a breakdown in one transaction', async () => {
      const input = plainToInstance(CreateBookCostBreakdownDTO, {
        ...base,
        items: [
          { productionType: 'PRINTING', amount: '500.50', title: ' Press ' },
          { productionType: 'PAPER', amount: 300, note: '100 copies' },
        ],
      });
      expect(await validate(input)).toHaveLength(0);
      const { service, create, $transaction } = setup();
      await expect(
        service.createBookCostBreakdown('admin-1', input),
      ).resolves.toHaveLength(2);
      expect($transaction).toHaveBeenCalledTimes(1);
      expect(create.mock.calls.map(([args]) => args.data)).toEqual([
        expect.objectContaining({
          productionType: 'PRINTING',
          amount: new Prisma.Decimal('500.50'),
          title: 'Press',
        }),
        expect.objectContaining({
          productionType: 'PAPER',
          amount: new Prisma.Decimal(300),
          note: '100 copies',
        }),
      ]);
    });

    it('does not save a breakdown for a missing book', async () => {
      const { service, create } = setup(null);
      await expect(
        service.createBookCostBreakdown('admin-1', {
          bookId: 'nope',
          date: new Date(),
          items: [{ productionType: ProductionCostType.PAPER, amount: 1 }],
        }),
      ).rejects.toThrow('Book not found');
      expect(create).not.toHaveBeenCalled();
    });

    it.each([
      ['no items', []],
      ['FULL in a breakdown', [{ productionType: 'FULL', amount: 1 }]],
      ['a zero amount', [{ productionType: 'PAPER', amount: 0 }]],
      [
        'a repeated type',
        [
          { productionType: 'PAPER', amount: 1 },
          { productionType: 'PAPER', amount: 2 },
        ],
      ],
    ])('rejects %s', async (_name, items) => {
      const input = plainToInstance(CreateBookCostBreakdownDTO, {
        ...base,
        items,
      });
      expect((await validate(input)).length).toBeGreaterThan(0);
    });
  });

  it('rejects salary costs for users outside WORKER and ADMIN roles', async () => {
    const create = jest.fn();
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'user-1',
          role: UserRole.SUPER_ADMIN,
        }),
      },
      costEntry: { create },
    } as unknown as PrismaService;
    const service = new CostsService(prisma);

    await expect(
      service.createSalaryCost('admin-1', {
        employeeId: 'user-1',
        amount: 100,
        date: new Date('2026-11-01T00:00:00.000Z'),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });

  it('records payout costs with a unique payout reference for duplicate events', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      costEntry: { createMany },
    } as unknown as PrismaService;
    const service = new CostsService(prisma);
    const event = {
      payoutId: 'payout-1',
      amount: new Prisma.Decimal('500.00'),
      payoutCode: 'PR-1001',
      paidAt: new Date('2026-11-20T08:30:00.000Z'),
      createdById: 'admin-1',
    };

    await service.handlePayoutPaid(event);
    await service.handlePayoutPaid(event);

    expect(createMany).toHaveBeenCalledTimes(2);
    expect(createMany).toHaveBeenCalledWith({
      data: [
        {
          payoutId: 'payout-1',
          category: CostCategory.AUTHOR_COMMISSION,
          amount: new Prisma.Decimal('500.00'),
          title: 'Royalty payout PR-1001',
          date: event.paidAt,
          createdById: 'admin-1',
        },
      ],
      skipDuplicates: true,
    });
  });

  it('exports cost data as UTF-8 CSV with a BOM', async () => {
    const prisma = {
      costEntry: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    const file = await new CostsService(prisma).exportCsv({ month: '2026-11' });
    const contents = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const stream = file.getStream();
      stream.on('data', (chunk: Buffer | string) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', reject);
    });

    expect(contents.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  });
});
