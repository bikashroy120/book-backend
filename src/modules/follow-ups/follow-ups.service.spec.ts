import { UserRole } from '@prisma/client';
import type { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../core/database/prisma.service';
import {
  DEFAULT_FOLLOW_UP_DAILY_TARGET,
  FollowUpsService,
} from './follow-ups.service';

describe('FollowUpsService', () => {
  it('limits worker queues to follow-ups assigned to the current worker', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      followUp: {
        findMany,
        count: jest.fn().mockResolvedValue(0),
      },
      followUpLog: { count: jest.fn().mockResolvedValue(0) },
      order: { groupBy: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    const service = new FollowUpsService(prisma);
    const worker: AuthUser = {
      id: 'worker-1',
      email: 'worker@example.test',
      role: UserRole.WORKER,
    };

    await service.list(worker, { scope: 'all', page: 1, limit: 20 });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { assignedToId: 'worker-1' },
      }),
    );
  });

  it('reports daily progress against the configured target for one Dhaka day', async () => {
    const groupBy = jest
      .fn()
      .mockResolvedValue([{ followUpId: 'f-1' }, { followUpId: 'f-2' }]);
    const logCount = jest.fn().mockResolvedValue(3);
    const prisma = {
      followUp: { count: jest.fn().mockResolvedValue(5) },
      followUpLog: { groupBy, count: logCount },
      setting: { findUnique: jest.fn().mockResolvedValue({ value: 10 }) },
    } as unknown as PrismaService;
    const service = new FollowUpsService(prisma);
    const moderator: AuthUser = {
      id: 'mod-1',
      email: 'mod@example.test',
      role: UserRole.MODERATOR,
    };

    const stats = await service.stats(moderator, { date: '2026-12-14' });

    expect(stats).toMatchObject({
      assigned: 5,
      completed: 2,
      totalCalls: 3,
      dailyTarget: 10,
      remaining: 8,
    });
    // 2026-12-14 00:00 in Dhaka is 2026-12-13 18:00 UTC.
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          actorId: 'mod-1',
          createdAt: {
            gte: new Date('2026-12-13T18:00:00.000Z'),
            lt: new Date('2026-12-14T18:00:00.000Z'),
          },
        }) as unknown,
      }),
    );
  });

  it('lists only active workers and moderators as assignees', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { user: { findMany } } as unknown as PrismaService;
    const service = new FollowUpsService(prisma);

    await service.assignees();

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          role: { in: [UserRole.WORKER, UserRole.MODERATOR] },
          status: 'ACTIVE',
        },
      }),
    );
  });

  it('falls back to the default daily target when none is configured', async () => {
    const prisma = {
      followUp: { count: jest.fn().mockResolvedValue(0) },
      followUpLog: {
        groupBy: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      setting: { findUnique: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaService;
    const service = new FollowUpsService(prisma);
    const worker: AuthUser = {
      id: 'worker-1',
      email: 'worker@example.test',
      role: UserRole.WORKER,
    };

    await expect(service.stats(worker, {})).resolves.toMatchObject({
      completed: 0,
      dailyTarget: DEFAULT_FOLLOW_UP_DAILY_TARGET,
      remaining: DEFAULT_FOLLOW_UP_DAILY_TARGET,
    });
  });
});
