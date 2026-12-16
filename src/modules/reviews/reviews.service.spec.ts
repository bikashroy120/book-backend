import { ForbiddenException } from '@nestjs/common';
import { BookStatus, ReviewStatus } from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { ReviewsService } from './reviews.service';

describe('ReviewsService', () => {
  const input = {
    bookId: 'book-1',
    rating: 5,
    title: 'Excellent',
    comment: 'A thoughtful and enjoyable read.',
  };

  it('requires a delivered or completed customer order before review creation', async () => {
    const reviewCreate = jest.fn();
    const service = new ReviewsService({
      book: {
        findUnique: jest.fn().mockResolvedValue({ id: 'book-1' }),
        findFirst: jest.fn().mockResolvedValue({ id: 'book-1' }),
      },
      orderItem: { findFirst: jest.fn().mockResolvedValue(null) },
      review: { create: reviewCreate },
    } as unknown as PrismaService);

    await expect(service.create('reader-1', input)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(reviewCreate).not.toHaveBeenCalled();
  });

  it('creates verified reviews only after finding a qualifying completed order', async () => {
    const reviewCreate = jest.fn().mockResolvedValue({
      id: 'review-1',
      status: ReviewStatus.PENDING,
      isVerifiedPurchase: true,
    });
    const orderItemFind = jest.fn().mockResolvedValue({ id: 'item-1' });
    const service = new ReviewsService({
      book: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'book-1', status: BookStatus.PUBLISHED }),
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'book-1', status: BookStatus.PUBLISHED }),
      },
      orderItem: { findFirst: orderItemFind },
      review: { create: reviewCreate },
    } as unknown as PrismaService);

    await expect(service.create('reader-1', input)).resolves.toMatchObject({
      status: ReviewStatus.PENDING,
      isVerifiedPurchase: true,
    });
    expect(orderItemFind).toHaveBeenCalledTimes(1);
  });

  it('creates verified package reviews only after a delivered package order', async () => {
    const packageInput = {
      bundleId: 'bundle-1',
      rating: 5,
      title: 'Excellent package',
      comment: 'These books were useful and the package was a good value.',
    };
    const reviewCreate = jest.fn().mockResolvedValue({
      id: 'review-2',
      bundleId: 'bundle-1',
      status: ReviewStatus.PENDING,
      isVerifiedPurchase: true,
    });
    const orderItemFind = jest.fn().mockResolvedValue({ id: 'item-2' });
    const service = new ReviewsService({
      bookBundle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'bundle-1' }),
      },
      orderItem: { findFirst: orderItemFind },
      review: { create: reviewCreate },
    } as unknown as PrismaService);

    await expect(
      service.create('reader-1', packageInput),
    ).resolves.toMatchObject({
      bundleId: 'bundle-1',
      status: ReviewStatus.PENDING,
      isVerifiedPurchase: true,
    });
    expect(orderItemFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          bundleIdSnapshot: 'bundle-1',
        }),
      }),
    );
    expect(reviewCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          bundleId: 'bundle-1',
          userId: 'reader-1',
          isVerifiedPurchase: true,
        }),
      }),
    );
  });

  it('rejects package reviews without a qualifying package purchase', async () => {
    const reviewCreate = jest.fn();
    const service = new ReviewsService({
      bookBundle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'bundle-1' }),
      },
      orderItem: { findFirst: jest.fn().mockResolvedValue(null) },
      review: { create: reviewCreate },
    } as unknown as PrismaService);

    await expect(
      service.create('reader-1', {
        bundleId: 'bundle-1',
        rating: 5,
        comment: 'These books were useful and the package was a good value.',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(reviewCreate).not.toHaveBeenCalled();
  });
});
