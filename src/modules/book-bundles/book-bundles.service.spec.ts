import { BookStatus, BundleDiscountType, Prisma } from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { BookBundlesService } from './book-bundles.service';

describe('BookBundlesService', () => {
  it('rejects packages with fewer than 2 books', async () => {
    const bookFindMany = jest.fn();
    const service = new BookBundlesService({
      book: { findMany: bookFindMany },
    } as unknown as PrismaService);

    await expect(
      service.create({
        title: 'Book package',
        bookIds: ['book-1'],
        discountType: 'PERCENTAGE',
        discountValue: 10,
      }),
    ).rejects.toThrow('Select at least 2 published books');
    expect(bookFindMany).not.toHaveBeenCalled();
  });

  it.each([2, 5])(
    'accepts a package with %i books',
    async (bookCount) => {
      const books = Array.from({ length: bookCount }, (_, index) => ({
        id: `book-${index + 1}`,
        salePrice: new Prisma.Decimal(100),
      }));
      const bundle = {
        id: 'bundle-1',
        title: 'Book package',
        slug: 'book-package',
        description: null,
        coverImageUrl: null,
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
            coverImageUrl: null,
            stock: 5,
            status: BookStatus.PUBLISHED,
          },
        })),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const service = new BookBundlesService({
        book: { findMany: jest.fn().mockResolvedValue(books) },
        bookBundle: { create: jest.fn().mockResolvedValue(bundle) },
      } as unknown as PrismaService);

      const result = await service.create({
        title: bundle.title,
        bookIds: books.map((book) => book.id),
        discountType: 'PERCENTAGE',
        discountValue: 10,
      });

      expect(result.data.items).toHaveLength(bookCount);
      expect(result.data.isAvailable).toBe(true);
    },
  );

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
