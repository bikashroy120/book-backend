import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import type { CartBundleItemDTO, CartItemDTO } from './dto/cart.dto';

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

  async findMine(userId: string) {
    const [items, bundles] = await Promise.all([
      this.prisma.cartItem.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        select: {
          bookId: true,
          quantity: true,
          createdAt: true,
          updatedAt: true,
          book: { select: cartBookSelect },
        },
      }),
      this.prisma.cartBundleItem.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        select: {
          bundleId: true,
          quantity: true,
          bundle: {
            include: {
              items: {
                include: {
                  book: {
                    select: {
                      id: true,
                      title: true,
                      slug: true,
                      coverImageUrl: true,
                      salePrice: true,
                      stock: true,
                      status: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),
    ]);
    return {
      items,
      bundles: bundles.map((item) => {
        const basePrice = item.bundle.items.reduce(
          (sum, entry) => sum.plus(entry.book.salePrice),
          new Prisma.Decimal(0),
        );
        const bundlePrice =
          item.bundle.discountType === 'PERCENTAGE'
            ? basePrice
                .mul(new Prisma.Decimal(100).minus(item.bundle.discountValue))
                .div(100)
                .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
            : item.bundle.discountValue.greaterThan(basePrice)
              ? basePrice
              : item.bundle.discountValue;
        return {
          bundleId: item.bundleId,
          quantity: item.quantity,
          bundle: {
            id: item.bundle.id,
            title: item.bundle.title,
            slug: item.bundle.slug,
            description: item.bundle.description,
            discountType: item.bundle.discountType,
            discountValue: Number(item.bundle.discountValue),
            bundlePrice: Number(bundlePrice),
            basePrice: Number(basePrice),
            savings: Number(basePrice.minus(bundlePrice)),
            maxQuantity: Math.min(
              ...item.bundle.items.map((entry) => entry.book.stock),
            ),
            isAvailable: item.bundle.items.every(
              (entry) => entry.book.stock > 0,
            ),
            coverImageUrl:
              item.bundle.coverImageUrl ||
              item.bundle.items.find((entry) => entry.book.coverImageUrl)?.book
                .coverImageUrl ||
              null,
            items: item.bundle.items.map(({ book }) => ({
              id: book.id,
              title: book.title,
              slug: book.slug,
              coverImageUrl: book.coverImageUrl,
              salePrice: Number(book.salePrice),
              stock: book.stock,
            })),
          },
        };
      }),
    };
  }

  /**
   * Saves the storefront cart. Unknown book ids are skipped (a book may have
   * been deleted since it was added); duplicates are summed.
   */
  async replace(
    userId: string,
    items: CartItemDTO[],
    bundles: CartBundleItemDTO[] = [],
  ) {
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
    const bundleQuantities = new Map<string, number>();
    for (const item of bundles) {
      bundleQuantities.set(
        item.bundleId,
        Math.min(
          999,
          (bundleQuantities.get(item.bundleId) ?? 0) + item.quantity,
        ),
      );
    }
    const knownBundles = bundleQuantities.size
      ? await this.prisma.bookBundle.findMany({
          where: {
            id: { in: [...bundleQuantities.keys()] },
            isActive: true,
            items: { every: { book: { status: 'PUBLISHED' } } },
          },
          select: { id: true },
        })
      : [];
    const bundleIds = knownBundles.map((bundle) => bundle.id);

    await this.prisma.$transaction([
      this.prisma.cartItem.deleteMany({
        where: { userId, bookId: { notIn: bookIds } },
      }),
      this.prisma.cartBundleItem.deleteMany({
        where: { userId, bundleId: { notIn: bundleIds } },
      }),
      ...bookIds.map((bookId) =>
        this.prisma.cartItem.upsert({
          where: { userId_bookId: { userId, bookId } },
          create: { userId, bookId, quantity: quantities.get(bookId)! },
          update: { quantity: quantities.get(bookId)! },
        }),
      ),
      ...bundleIds.map((bundleId) =>
        this.prisma.cartBundleItem.upsert({
          where: { userId_bundleId: { userId, bundleId } },
          create: {
            userId,
            bundleId,
            quantity: bundleQuantities.get(bundleId)!,
          },
          update: { quantity: bundleQuantities.get(bundleId)! },
        }),
      ),
    ]);
    return this.findMine(userId);
  }
}
