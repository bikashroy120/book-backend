import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import type { CartItemDTO } from './dto/cart.dto';

/** Book fields shown for a cart line (storefront and admin). */
export const cartBookSelect = {
  id: true,
  title: true,
  slug: true,
  authorName: true,
  coverImageUrl: true,
  price: true,
  discountPercent: true,
  salePrice: true,
  stock: true,
  availability: true,
  status: true,
} satisfies Prisma.BookSelect;

@Injectable()
export class CartService {
  constructor(private readonly prisma: PrismaService) {}

  findMine(userId: string) {
    return this.prisma.cartItem
      .findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        select: {
          bookId: true,
          quantity: true,
          createdAt: true,
          updatedAt: true,
          book: { select: cartBookSelect },
        },
      })
      .then((items) => ({ items }));
  }

  /**
   * Saves the storefront cart. Unknown book ids are skipped (a book may have
   * been deleted since it was added); duplicates are summed.
   */
  async replace(userId: string, items: CartItemDTO[]) {
    const quantities = new Map<string, number>();
    for (const item of items) {
      quantities.set(
        item.bookId,
        Math.min(999, (quantities.get(item.bookId) ?? 0) + item.quantity),
      );
    }
    const known = quantities.size
      ? await this.prisma.book.findMany({
          where: { id: { in: [...quantities.keys()] } },
          select: { id: true },
        })
      : [];
    const bookIds = known.map((book) => book.id);

    await this.prisma.$transaction([
      this.prisma.cartItem.deleteMany({
        where: { userId, bookId: { notIn: bookIds } },
      }),
      ...bookIds.map((bookId) =>
        this.prisma.cartItem.upsert({
          where: { userId_bookId: { userId, bookId } },
          create: { userId, bookId, quantity: quantities.get(bookId)! },
          update: { quantity: quantities.get(bookId)! },
        }),
      ),
    ]);
    return this.findMine(userId);
  }
}
