import { UserRole } from '@prisma/client';
import type { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../core/database/prisma.service';
import { FollowUpsService } from './follow-ups.service';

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
});
