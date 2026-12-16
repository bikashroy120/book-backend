import { BookStatus, BundleDiscountType, Prisma } from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { BookBundlesService } from './book-bundles.service';

describe('BookBundlesService', () => {
  it('saves and returns a package-specific cover image', async () => {
    const coverImageUrl = 'https://example.test/package-cover.jpg';
    const books = ['book-1', 'book-2', 'book-3'].map((id) => ({
      id,
      salePrice: new Prisma.Decimal(100),
    }));
    const bundle = {
      id: 'bundle-1',
      title: 'Book package',
      slug: 'book-package',
      description: null,
      coverImageUrl,
      discountType: BundleDiscountType.PERCENTAGE,
      discountValue: new Prisma.Decimal(10),
      isActive: true,
      items: books.map((book) => ({
        bookId: book.id,
        book: {
          ...book,
          title: book.id,
          slug: book.id,
          authorName: 'Author',
          coverImageUrl: `https://example.test/${book.id}.jpg`,
          stock: 5,
          status: BookStatus.PUBLISHED,
        },
      })),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const createBundle = jest.fn().mockResolvedValue(bundle);
    const service = new BookBundlesService({
      book: { findMany: jest.fn().mockResolvedValue(books) },
      bookBundle: { create: createBundle },
    } as unknown as PrismaService);

    const result = await service.create({
      title: bundle.title,
      description: '',
      coverImageUrl,
      bookIds: books.map((book) => book.id),
      discountType: 'PERCENTAGE',
      discountValue: 10,
    });

    expect(createBundle).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ coverImageUrl }),
      }),
    );
    expect(result.data.coverImageUrl).toBe(coverImageUrl);
  });
});
