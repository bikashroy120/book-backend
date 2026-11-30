import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole, UserStatus } from '@prisma/client';
import { pageMeta, pageSkip } from '../../common/utils/pagination';
import { PrismaService } from '../../core/database/prisma.service';
import type { CreateEmployeeActivityDTO } from './dto/create-employee-activity.dto';
import type { EmployeeAttendanceQueryDTO } from './dto/employee-attendance-query.dto';
import type { UpdateEmployeeProfileDTO } from './dto/update-employee-profile.dto';

function dhakaWorkDate(now: Date): Date {
  const dhaka = new Date(now.getTime() + 6 * 60 * 60 * 1000);
  return new Date(
    Date.UTC(dhaka.getUTCFullYear(), dhaka.getUTCMonth(), dhaka.getUTCDate()),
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
    const [data, total] = await Promise.all([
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
          status: true,
          jobTitle: true,
          department: true,
          joinedAt: true,
          shiftStart: true,
          shiftEnd: true,
          monthlySalary: true,
        },
      }),
      this.prisma.user.count({ where }),
    ]);
    return { data, meta: pageMeta(page, limit, total) };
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
