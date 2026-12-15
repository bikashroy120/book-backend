import type { PrismaService } from '../../core/database/prisma.service';
import { CartService } from './cart.service';

describe('CartService.replace', () => {
  function setup(knownIds: string[]) {
    const deleteMany = jest.fn((args: unknown) => args);
    const upsert = jest.fn((args: unknown) => args);
    const transaction = jest.fn((ops: unknown[]) => Promise.resolve(ops));
    const findMany = jest.fn((args: { where: { id: { in: string[] } } }) =>
      Promise.resolve(
        args.where.id.in
          .filter((id) => knownIds.includes(id))
          .map((id) => ({ id })),
      ),
    );
    const prisma = {
      book: { findMany },
      cartItem: {
        deleteMany,
        upsert,
        findMany: jest.fn(() => Promise.resolve([])),
      },
      $transaction: transaction,
    } as unknown as PrismaService;
    return { service: new CartService(prisma), deleteMany, upsert, findMany };
  }

  it('sums duplicates, skips unknown books and removes the rest', async () => {
    const { service, deleteMany, upsert } = setup(['b1', 'b2']);
    await service.replace('u1', [
      { bookId: 'b1', quantity: 2 },
      { bookId: 'b1', quantity: 3 },
      { bookId: 'b2', quantity: 1 },
      { bookId: 'gone', quantity: 4 },
    ]);
    expect(deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1', bookId: { notIn: ['b1', 'b2'] } },
    });
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_bookId: { userId: 'u1', bookId: 'b1' } },
        create: { userId: 'u1', bookId: 'b1', quantity: 5 },
        update: { quantity: 5 },
      }),
    );
  });

  it('an empty cart clears everything without a book lookup', async () => {
    const { service, deleteMany, upsert, findMany } = setup([]);
    await service.replace('u1', []);
    expect(findMany).not.toHaveBeenCalled();
    expect(deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1', bookId: { notIn: [] } },
    });
    expect(upsert).not.toHaveBeenCalled();
  });
});
