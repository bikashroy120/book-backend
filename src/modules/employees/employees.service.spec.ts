import { ConflictException, NotFoundException } from '@nestjs/common';
import { UserRole, UserStatus } from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { EmployeesService } from './employees.service';

describe('EmployeesService', () => {
  it('creates one attendance check-in per Dhaka workday', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-04T20:00:00.000Z'));
    const create = jest.fn().mockResolvedValue({ id: 'attendance-1' });
    const prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue({ id: 'worker-1' }),
      },
      employeeAttendance: {
        findUnique: jest.fn().mockResolvedValue(null),
        create,
      },
    } as unknown as PrismaService;
    const service = new EmployeesService(prisma);

    try {
      await expect(service.checkIn('worker-1')).resolves.toEqual({
        id: 'attendance-1',
      });
      expect(create).toHaveBeenCalledWith({
        data: {
          employeeId: 'worker-1',
          workDate: new Date('2026-04-05T00:00:00.000Z'),
          checkInAt: new Date('2026-04-04T20:00:00.000Z'),
          checkInNote: undefined,
        },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('rejects duplicate check-ins and inactive/non-worker accounts', async () => {
    const attendance = {
      id: 'attendance-1',
      checkOutAt: null,
    };
    const userFindFirst = jest.fn().mockResolvedValueOnce({ id: 'worker-1' });
    const attendanceCreate = jest.fn();
    const prisma = {
      user: {
        findFirst: userFindFirst,
      },
      employeeAttendance: {
        findUnique: jest.fn().mockResolvedValue(attendance),
        create: attendanceCreate,
      },
    } as unknown as PrismaService;
    const service = new EmployeesService(prisma);

    await expect(service.checkIn('worker-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.checkIn('inactive-worker')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(attendanceCreate).not.toHaveBeenCalled();
    expect(userFindFirst).toHaveBeenCalledWith({
      where: {
        id: 'inactive-worker',
        role: UserRole.WORKER,
        status: UserStatus.ACTIVE,
      },
      select: { id: true },
    });
  });

  it('checks out the latest open attendance, including an overnight shift', async () => {
    const openAttendance = {
      id: 'attendance-1',
      employeeId: 'worker-1',
      checkOutAt: null,
    };
    const attendanceFindFirst = jest.fn().mockResolvedValue(openAttendance);
    const prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue({ id: 'worker-1' }),
      },
      employeeAttendance: {
        findFirst: attendanceFindFirst,
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          ...openAttendance,
          checkOutAt: new Date(),
        }),
      },
    } as unknown as PrismaService;
    const service = new EmployeesService(prisma);

    await expect(service.checkOut('worker-1')).resolves.toMatchObject({
      id: 'attendance-1',
    });
    expect(attendanceFindFirst).toHaveBeenCalledWith({
      where: { employeeId: 'worker-1', checkOutAt: null },
      orderBy: { checkInAt: 'desc' },
    });
  });
});
