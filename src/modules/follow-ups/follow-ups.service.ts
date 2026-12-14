import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FollowUpStatus, Prisma, UserRole, UserStatus } from '@prisma/client';
import { ADMIN_ROLES } from '../../common/constants/roles';
import type { AuthUser } from '../../common/types/auth-user';
import { pageMeta, pageSkip } from '../../common/utils/pagination';
import { PrismaService } from '../../core/database/prisma.service';
import type { AssignFollowUpDTO } from './dto/assign-follow-up.dto';
import type { CreateFollowUpLogDTO } from './dto/create-follow-up-log.dto';
import type { FollowUpQueryDTO } from './dto/follow-up-query.dto';
import type { FollowUpStatsQueryDTO } from './dto/follow-up-stats-query.dto';

const customerSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  createdAt: true,
  _count: { select: { orders: true, wishlist: true } },
} satisfies Prisma.UserSelect;

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_FOLLOW_UP_DAILY_TARGET = 20;
const FOLLOW_UP_TARGET_SETTING = 'followup_daily_target';
// Logs written by assign(); they are not customer contacts.
const ASSIGNMENT_NOTE_PREFIX = 'Assigned to staff member';

function dhakaTodayRange() {
  const shifted = new Date(Date.now() + DHAKA_OFFSET_MS);
  const start = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
  );
  return {
    gte: new Date(start - DHAKA_OFFSET_MS),
    lt: new Date(start + DAY_MS - DHAKA_OFFSET_MS),
  };
}

/** UTC range covering one Asia/Dhaka calendar day given as YYYY-MM-DD. */
function dhakaDayRange(date: string) {
  const start = new Date(`${date}T00:00:00.000Z`).getTime();
  if (Number.isNaN(start)) {
    throw new BadRequestException('date is not a valid calendar date');
  }
  return {
    gte: new Date(start - DHAKA_OFFSET_MS),
    lt: new Date(start + DAY_MS - DHAKA_OFFSET_MS),
  };
}

function readDailyTarget(value: Prisma.JsonValue | undefined): number {
  const target = Number(value);
  return Number.isInteger(target) && target > 0
    ? target
    : DEFAULT_FOLLOW_UP_DAILY_TARGET;
}

@Injectable()
export class FollowUpsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: AuthUser, query: FollowUpQueryDTO) {
    const { page, limit, skip, take } = pageSkip(query.page, query.limit);
    const isWorker = user.role === UserRole.WORKER;
    const scope = isWorker ? 'mine' : (query.scope ?? 'all');
    const where: Prisma.FollowUpWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(scope === 'mine' ? { assignedToId: user.id } : {}),
      ...(scope === 'unassigned' ? { assignedToId: null } : {}),
      ...(query.search
        ? {
            customer: {
              is: {
                OR: [
                  { name: { contains: query.search, mode: 'insensitive' } },
                  { email: { contains: query.search, mode: 'insensitive' } },
                  { phone: { contains: query.search, mode: 'insensitive' } },
                ],
              },
            },
          }
        : {}),
    };
    const [data, total, completedToday] = await Promise.all([
      this.prisma.followUp.findMany({
        where,
        skip,
        take,
        orderBy: [{ updatedAt: 'desc' }],
        include: {
          customer: { select: customerSelect },
          assignedTo: { select: { id: true, name: true, email: true } },
          _count: { select: { logs: true } },
        },
      }),
      this.prisma.followUp.count({ where }),
      this.prisma.followUpLog.count({
        where: {
          ...(isWorker ? { followUp: { is: { assignedToId: user.id } } } : {}),
          status: FollowUpStatus.PLACED_ORDER,
          createdAt: dhakaTodayRange(),
        },
      }),
    ]);
    const customerIds = data.map((item) => item.customerId);
    const spending = customerIds.length
      ? await this.prisma.order.groupBy({
          by: ['customerId'],
          where: {
            customerId: { in: customerIds },
            status: { not: 'CANCELLED' },
          },
          _sum: { total: true },
        })
      : [];
    const spendingByCustomer = new Map(
      spending.map((group) => [
        group.customerId,
        group._sum.total ?? new Prisma.Decimal(0),
      ]),
    );
    return {
      data: data.map((item) => ({
        ...item,
        customer: {
          ...item.customer,
          totalSpent:
            spendingByCustomer.get(item.customerId) ?? new Prisma.Decimal(0),
        },
      })),
      meta: pageMeta(page, limit, total),
      summary: { completedToday },
    };
  }

  /**
   * Daily follow-up progress for the current staff member: customers contacted
   * that day versus the configured daily target (Setting `followup_daily_target`).
   */
  async stats(user: AuthUser, query: FollowUpStatsQueryDTO) {
    const range = query.date ? dhakaDayRange(query.date) : dhakaTodayRange();
    const [assigned, dueToday, contactedGroups, totalCalls, targetSetting] =
      await Promise.all([
        this.prisma.followUp.count({ where: { assignedToId: user.id } }),
        this.prisma.followUp.count({
          where: {
            assignedToId: user.id,
            nextFollowUpAt: { lt: range.lt },
            status: { not: FollowUpStatus.PLACED_ORDER },
          },
        }),
        this.prisma.followUpLog.groupBy({
          by: ['followUpId'],
          where: {
            actorId: user.id,
            createdAt: range,
            NOT: { note: { startsWith: ASSIGNMENT_NOTE_PREFIX } },
          },
        }),
        this.prisma.followUpLog.count({
          where: {
            actorId: user.id,
            createdAt: range,
            NOT: { note: { startsWith: ASSIGNMENT_NOTE_PREFIX } },
          },
        }),
        this.prisma.setting.findUnique({
          where: { key: FOLLOW_UP_TARGET_SETTING },
          select: { value: true },
        }),
      ]);
    const dailyTarget = readDailyTarget(targetSetting?.value);
    const completed = contactedGroups.length;
    return {
      date: query.date ?? null,
      assigned,
      dueToday,
      completed,
      totalCalls,
      dailyTarget,
      remaining: Math.max(dailyTarget - completed, 0),
    };
  }

  /** Active staff members a customer can be assigned to (matches assign()). */
  assignees() {
    return this.prisma.user.findMany({
      where: {
        role: { in: [UserRole.WORKER, UserRole.MODERATOR] },
        status: UserStatus.ACTIVE,
      },
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, email: true, role: true },
    });
  }

  async listCustomers(user: AuthUser, query: FollowUpQueryDTO) {
    if (user.role === UserRole.WORKER) {
      throw new ForbiddenException('Only managers can browse all customers');
    }
    const { page, limit, skip, take } = pageSkip(query.page, query.limit);
    const where: Prisma.UserWhereInput = {
      role: UserRole.USER,
      status: UserStatus.ACTIVE,
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              { phone: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [customers, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        select: {
          ...customerSelect,
          customerFollowUp: {
            select: {
              id: true,
              assignedToId: true,
              status: true,
              updatedAt: true,
            },
          },
        },
      }),
      this.prisma.user.count({ where }),
    ]);
    const customerIds = customers.map((customer) => customer.id);
    const spending = customerIds.length
      ? await this.prisma.order.groupBy({
          by: ['customerId'],
          where: {
            customerId: { in: customerIds },
            status: { not: 'CANCELLED' },
          },
          _sum: { total: true },
        })
      : [];
    const spendingByCustomer = new Map(
      spending.map((group) => [
        group.customerId,
        group._sum.total ?? new Prisma.Decimal(0),
      ]),
    );
    const data = customers.map((customer) => ({
      ...customer,
      totalSpent: spendingByCustomer.get(customer.id) ?? new Prisma.Decimal(0),
    }));
    return { data, meta: pageMeta(page, limit, total) };
  }

  async customerDetails(user: AuthUser, customerId: string) {
    await this.assertAccess(user, customerId);
    const customer = await this.prisma.user.findFirst({
      where: { id: customerId, role: UserRole.USER },
      select: {
        ...customerSelect,
        addresses: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            district: true,
            upazila: true,
            details: true,
            isDefault: true,
          },
        },
        orders: {
          orderBy: { placedAt: 'desc' },
          take: 10,
          select: {
            id: true,
            orderNo: true,
            status: true,
            total: true,
            placedAt: true,
          },
        },
        customerFollowUp: {
          include: {
            assignedTo: { select: { id: true, name: true } },
          },
        },
      },
    });
    if (!customer) throw new NotFoundException('Customer not found');
    return customer;
  }

  async assign(actor: AuthUser, customerId: string, input: AssignFollowUpDTO) {
    const [customer, assignee] = await Promise.all([
      this.prisma.user.findFirst({
        where: { id: customerId, role: UserRole.USER },
        select: { id: true },
      }),
      this.prisma.user.findFirst({
        where: {
          id: input.assignedToId,
          role: { in: [UserRole.WORKER, UserRole.MODERATOR] },
          status: UserStatus.ACTIVE,
        },
        select: { id: true },
      }),
    ]);
    if (!customer) throw new NotFoundException('Customer not found');
    if (!assignee) throw new NotFoundException('Active staff member not found');
    return this.prisma.$transaction(async (transaction) => {
      const followUp = await transaction.followUp.upsert({
        where: { customerId },
        create: {
          customerId,
          assignedToId: assignee.id,
          status: FollowUpStatus.PENDING,
        },
        update: { assignedToId: assignee.id },
      });
      await transaction.followUpLog.create({
        data: {
          followUpId: followUp.id,
          actorId: actor.id,
          note: `Assigned to staff member ${assignee.id}`,
        },
      });
      return followUp;
    });
  }

  async addLog(
    actor: AuthUser,
    customerId: string,
    input: CreateFollowUpLogDTO,
  ) {
    await this.assertAccess(actor, customerId);
    const customer = await this.prisma.user.findFirst({
      where: { id: customerId, role: UserRole.USER },
      select: { id: true },
    });
    if (!customer) throw new NotFoundException('Customer not found');
    return this.prisma.$transaction(async (transaction) => {
      const followUp = await transaction.followUp.upsert({
        where: { customerId },
        create: {
          customerId,
          assignedToId: actor.role === UserRole.WORKER ? actor.id : null,
          status: input.status ?? FollowUpStatus.PENDING,
          nextFollowUpAt: input.nextFollowUpAt ?? null,
          latestNote: input.note,
        },
        update: {
          ...(input.status ? { status: input.status } : {}),
          ...(input.nextFollowUpAt !== undefined
            ? { nextFollowUpAt: input.nextFollowUpAt }
            : {}),
          latestNote: input.note,
        },
      });
      const log = await transaction.followUpLog.create({
        data: {
          followUpId: followUp.id,
          actorId: actor.id,
          note: input.note,
          status: input.status,
        },
      });
      return { followUp, log };
    });
  }

  async history(user: AuthUser, customerId: string) {
    await this.assertAccess(user, customerId);
    const followUp = await this.prisma.followUp.findUnique({
      where: { customerId },
      select: { id: true },
    });
    if (!followUp) return [];
    return this.prisma.followUpLog.findMany({
      where: { followUpId: followUp.id },
      orderBy: { createdAt: 'desc' },
      include: { actor: { select: { id: true, name: true, role: true } } },
    });
  }

  private async assertAccess(user: AuthUser, customerId: string) {
    if (ADMIN_ROLES.includes(user.role) || user.role === UserRole.MODERATOR) {
      return;
    }
    if (user.role !== UserRole.WORKER) {
      throw new ForbiddenException('Follow-up access is restricted');
    }
    const followUp = await this.prisma.followUp.findUnique({
      where: { customerId },
      select: { assignedToId: true },
    });
    if (!followUp || followUp.assignedToId !== user.id) {
      throw new ForbiddenException('This customer is not assigned to you');
    }
  }
}
