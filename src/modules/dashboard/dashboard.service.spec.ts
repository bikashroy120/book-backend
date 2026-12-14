import { Prisma, UserRole } from '@prisma/client';
import type { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../core/database/prisma.service';
import { DashboardService } from './dashboard.service';

describe('DashboardService', () => {
  it('returns moderation queue counts for moderator dashboards', async () => {
    const prisma = {
      manuscript: { count: jest.fn().mockResolvedValue(2) },
      review: {
        count: jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0),
      },
      magazine: { count: jest.fn().mockResolvedValue(3) },
      authorApplication: { count: jest.fn().mockResolvedValue(1) },
      contactMessage: { count: jest.fn().mockResolvedValue(1) },
    } as unknown as PrismaService;
    const service = new DashboardService(prisma);
    const moderator: AuthUser = {
      id: 'moderator-1',
      email: 'moderator@example.test',
      role: UserRole.MODERATOR,
    };

    await expect(service.getDashboard(moderator, {})).resolves.toEqual({
      queues: {
        pendingManuscripts: 2,
        pendingReviews: 1,
        reportedReviews: 0,
        pendingMagazines: 3,
        pendingAuthorApplications: 1,
        openInquiries: 1,
      },
    });
  });

  it('caches the admin dashboard for 60 seconds', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-28T12:00:00.000Z'));
    const bookCount = jest.fn().mockResolvedValue(5);
    const groupBy = jest.fn().mockResolvedValue([]);
    const queryRaw = jest.fn().mockResolvedValue([]);
    const prisma = {
      book: { count: bookCount, findMany: jest.fn().mockResolvedValue([]) },
      user: { count: jest.fn().mockResolvedValue(10) },
      order: {
        count: jest.fn().mockResolvedValue(12),
        aggregate: jest.fn().mockResolvedValue({
          _sum: { total: new Prisma.Decimal('100.00') },
        }),
      },
      costEntry: {
        aggregate: jest.fn().mockResolvedValue({
          _sum: { amount: new Prisma.Decimal('20.00') },
        }),
      },
      orderItem: { groupBy },
      $queryRaw: queryRaw,
    } as unknown as PrismaService;
    const service = new DashboardService(prisma);
    const admin: AuthUser = {
      id: 'admin-1',
      email: 'admin@example.test',
      role: UserRole.ADMIN,
    };

    try {
      const dashboard = await service.getDashboard(admin, {
        month: '2026-11',
      });
      const trends = (dashboard as { monthlyTrends?: unknown })
        .monthlyTrends as {
        year: number;
        months: { month: number; revenue: Prisma.Decimal }[];
      };
      expect(trends.year).toBe(2026);
      expect(trends.months.map((month) => month.month)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
      ]);
      expect(trends.months[0].revenue.toNumber()).toBe(0);
      await service.getDashboard(admin, { month: '2026-11' });
      expect(bookCount).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(60_001);
      await service.getDashboard(admin, { month: '2026-11' });
      expect(bookCount).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('returns reader dashboard counts and the most recent orders', async () => {
    const prisma = {
      order: {
        count: jest.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(5),
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'order-1',
            orderNo: 'ORD-1',
            total: new Prisma.Decimal('120.00'),
          },
        ]),
      },
      wishlist: { count: jest.fn().mockResolvedValue(3) },
      review: { count: jest.fn().mockResolvedValue(4) },
    } as unknown as PrismaService;
    const service = new DashboardService(prisma);
    const user: AuthUser = {
      id: 'reader-1',
      email: 'reader@example.test',
      role: UserRole.USER,
    };

    await expect(service.getDashboard(user, {})).resolves.toMatchObject({
      activeOrders: 2,
      deliveredOrders: 5,
      wishlistCount: 3,
      reviewsCount: 4,
      recentOrders: [{ id: 'order-1' }],
    });
  });
});
