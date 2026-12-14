import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CostCategory, Prisma, UserRole, UserStatus } from '@prisma/client';
import { pageMeta, pageSkip } from '../../common/utils/pagination';
import { PrismaService } from '../../core/database/prisma.service';
import type { CreateEmployeeActivityDTO } from './dto/create-employee-activity.dto';
import type { EmployeeAttendanceQueryDTO } from './dto/employee-attendance-query.dto';
import type { ManualAttendanceDTO } from './dto/manual-attendance.dto';
import type { UpdateEmployeeProfileDTO } from './dto/update-employee-profile.dto';

// Bangladesh has no daylight saving time, so Dhaka is always UTC+6.
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

function dhakaWorkDate(now: Date): Date {
  const dhaka = new Date(now.getTime() + DHAKA_OFFSET_MS);
  return new Date(
    Date.UTC(dhaka.getUTCFullYear(), dhaka.getUTCMonth(), dhaka.getUTCDate()),
  );
}

/** Convert a Dhaka wall-clock time (HH:mm) on a YYYY-MM-DD date to a UTC instant. */
function dhakaTimeOnDate(date: string, time: string): Date {
  return new Date(
    new Date(`${date}T${time}:00.000Z`).getTime() - DHAKA_OFFSET_MS,
  );
}

@Injectable()
export class EmployeesService {
  constructor(private readonly prisma: PrismaService) {}

  async getProfile(employeeId: string) {
    await this.ensureWorker(employeeId);
    const employee = await this.prisma.user.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        status: true,
        jobTitle: true,
        department: true,
        joinedAt: true,
        shiftStart: true,
        shiftEnd: true,
        monthlySalary: true,
      },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    return employee;
  }

  async listEmployees(
    pageInput?: number,
    limitInput?: number,
    search?: string,
  ) {
    const { page, limit, skip, take } = pageSkip(pageInput, limitInput);
    const where: Prisma.UserWhereInput = {
      role: UserRole.WORKER,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
              { phone: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const today = dhakaWorkDate(new Date());
    const [employees, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          avatarUrl: true,
          status: true,
          lastLoginAt: true,
          createdAt: true,
          jobTitle: true,
          department: true,
          joinedAt: true,
          shiftStart: true,
          shiftEnd: true,
          monthlySalary: true,
          employeeAttendances: {
            where: { workDate: today },
            take: 1,
          },
          employeeActivities: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { id: true, title: true, createdAt: true },
          },
          _count: {
            select: { employeeAttendances: true, employeeActivities: true },
          },
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    const salaryTotals = employees.length
      ? await this.prisma.costEntry.groupBy({
          by: ['employeeId'],
          where: {
            category: CostCategory.EMPLOYEE_SALARY,
            employeeId: { in: employees.map((employee) => employee.id) },
          },
          _sum: { amount: true },
          _count: { _all: true },
        })
      : [];
    const salaryByEmployee = new Map(
      salaryTotals.map((row) => [row.employeeId, row]),
    );

    const data = employees.map(
      ({ employeeAttendances, employeeActivities, _count, ...employee }) => {
        const salary = salaryByEmployee.get(employee.id);
        return {
          ...employee,
          todayAttendance: employeeAttendances[0] ?? null,
          latestActivity: employeeActivities[0] ?? null,
          attendanceDays: _count.employeeAttendances,
          activityCount: _count.employeeActivities,
          totalSalaryPaid: salary?._sum.amount ?? new Prisma.Decimal(0),
          salaryPaymentCount: salary?._count._all ?? 0,
        };
      },
    );
    return { data, meta: pageMeta(page, limit, total) };
  }

  /** Create or correct one day's attendance on behalf of an employee. */
  async saveAttendance(employeeId: string, input: ManualAttendanceDTO) {
    await this.ensureWorker(employeeId);
    const workDate = new Date(`${input.date}T00:00:00.000Z`);
    if (Number.isNaN(workDate.getTime())) {
      throw new BadRequestException('date is not a valid calendar date');
    }
    if (workDate > dhakaWorkDate(new Date())) {
      throw new BadRequestException(
        'Attendance cannot be logged for a future date',
      );
    }
    const checkInAt = dhakaTimeOnDate(input.date, input.checkIn);
    const checkOutAt = input.checkOut
      ? dhakaTimeOnDate(input.date, input.checkOut)
      : null;
    if (checkOutAt && checkOutAt <= checkInAt) {
      throw new BadRequestException('checkOut must be later than checkIn');
    }
    const note = input.note?.trim() || null;
    return this.prisma.employeeAttendance.upsert({
      where: { employeeId_workDate: { employeeId, workDate } },
      create: {
        employeeId,
        workDate,
        checkInAt,
        checkOutAt,
        checkInNote: note,
      },
      update: { checkInAt, checkOutAt, checkInNote: note },
    });
  }

  async updateProfile(employeeId: string, input: UpdateEmployeeProfileDTO) {
    const employee = await this.prisma.user.findUnique({
      where: { id: employeeId },
      select: { id: true, role: true },
    });
    if (!employee || employee.role !== UserRole.WORKER) {
      throw new NotFoundException('Employee not found');
    }
    if (Object.keys(input).length === 0) {
      throw new BadRequestException('At least one profile field is required');
    }
    const data: Prisma.UserUpdateInput = {};
    if (input.phone !== undefined) data.phone = input.phone;
    if (input.joinedAt !== undefined) data.joinedAt = input.joinedAt;
    if (input.jobTitle !== undefined) data.jobTitle = input.jobTitle;
    if (input.department !== undefined) data.department = input.department;
    if (input.shiftStart !== undefined) data.shiftStart = input.shiftStart;
    if (input.shiftEnd !== undefined) data.shiftEnd = input.shiftEnd;
    if (input.monthlySalary !== undefined) {
      data.monthlySalary =
        input.monthlySalary === null
          ? null
          : new Prisma.Decimal(input.monthlySalary);
    }
    return this.prisma.user.update({
      where: { id: employeeId },
      data,
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        jobTitle: true,
        department: true,
        joinedAt: true,
        shiftStart: true,
        shiftEnd: true,
        monthlySalary: true,
      },
    });
  }

  async checkIn(employeeId: string, note?: string) {
    await this.ensureWorker(employeeId, true);
    const now = new Date();
    const workDate = dhakaWorkDate(now);
    const existing = await this.prisma.employeeAttendance.findUnique({
      where: { employeeId_workDate: { employeeId, workDate } },
    });
    if (existing) throw new ConflictException('Attendance already checked in');
    try {
      return await this.prisma.employeeAttendance.create({
        data: { employeeId, workDate, checkInAt: now, checkInNote: note },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Attendance already checked in');
      }
      throw error;
    }
  }

  async checkOut(employeeId: string, note?: string) {
    await this.ensureWorker(employeeId);
    const attendance = await this.prisma.employeeAttendance.findFirst({
      where: { employeeId, checkOutAt: null },
      orderBy: { checkInAt: 'desc' },
    });
    if (!attendance) {
      throw new NotFoundException('No open attendance check-in found');
    }
    const updated = await this.prisma.employeeAttendance.updateMany({
      where: { id: attendance.id, checkOutAt: null },
      data: { checkOutAt: new Date(), checkOutNote: note },
    });
    if (updated.count !== 1) {
      throw new ConflictException('Attendance already checked out');
    }
    return this.prisma.employeeAttendance.findUniqueOrThrow({
      where: { id: attendance.id },
    });
  }

  async listAttendance(employeeId: string, query: EmployeeAttendanceQueryDTO) {
    await this.ensureWorker(employeeId);
    const { page, limit, skip, take } = pageSkip(query.page, query.limit);
    if (query.from && query.to && query.from > query.to) {
      throw new BadRequestException('from cannot be later than to');
    }
    const where: Prisma.EmployeeAttendanceWhereInput = {
      employeeId,
      ...(query.from || query.to
        ? {
            workDate: {
              ...(query.from ? { gte: query.from } : {}),
              ...(query.to ? { lte: query.to } : {}),
            },
          }
        : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.employeeAttendance.findMany({
        where,
        skip,
        take,
        orderBy: { workDate: 'desc' },
      }),
      this.prisma.employeeAttendance.count({ where }),
    ]);
    return { data, meta: pageMeta(page, limit, total) };
  }

  async createActivity(employeeId: string, input: CreateEmployeeActivityDTO) {
    await this.ensureWorker(employeeId, true);
    return this.prisma.employeeActivity.create({
      data: { employeeId, title: input.title, description: input.description },
    });
  }

  async listActivities(
    employeeId: string,
    pageInput?: number,
    limitInput?: number,
  ) {
    await this.ensureWorker(employeeId);
    const { page, limit, skip, take } = pageSkip(pageInput, limitInput);
    const where = { employeeId };
    const [data, total] = await Promise.all([
      this.prisma.employeeActivity.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.employeeActivity.count({ where }),
    ]);
    return { data, meta: pageMeta(page, limit, total) };
  }

  private async ensureWorker(employeeId: string, activeOnly = false) {
    const worker = await this.prisma.user.findFirst({
      where: {
        id: employeeId,
        role: UserRole.WORKER,
        ...(activeOnly ? { status: UserStatus.ACTIVE } : {}),
      },
      select: { id: true },
    });
    if (!worker) {
      throw new NotFoundException(
        activeOnly ? 'Active employee not found' : 'Employee not found',
      );
    }
  }
}
