import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  CourierProvider,
  DeliveryStatus,
  FulfillmentStatus,
  FulfillmentType,
  OrderStatus,
  PaymentMethod,
  Prisma,
} from '@prisma/client';
import { pageMeta, pageSkip } from '../../common/utils/pagination';
import { PrismaService } from '../../core/database/prisma.service';
import { OrderManagementService } from '../order-management/order-management.service';
import {
  CourierIntegrationsService,
  toHttpError,
} from './courier-integrations.service';
import {
  BulkShipmentDTO,
  CancelShipmentDTO,
  CreateShipmentDTO,
  ShipmentsQueryDTO,
} from './dto/courier-integration.dto';
import { mapCourierStatus, trackingUrl } from './providers/status-map';

const shipmentSelect = {
  id: true,
  orderId: true,
  fulfillmentId: true,
  provider: true,
  merchantRef: true,
  consignmentId: true,
  trackingCode: true,
  courierStatus: true,
  recipientName: true,
  recipientPhone: true,
  recipientAddress: true,
  codAmount: true,
  deliveryFee: true,
  note: true,
  isCancelled: true,
  lastSyncedAt: true,
  createdAt: true,
  order: {
    select: { orderNo: true, status: true, deliveryStatus: true },
  },
  fulfillment: {
    select: { id: true, type: true, status: true, releaseDate: true },
  },
} satisfies Prisma.ShipmentSelect;

type ShipmentRow = Prisma.ShipmentGetPayload<{ select: typeof shipmentSelect }>;

const CLOSED_ORDER_STATUSES: OrderStatus[] = [
  OrderStatus.CANCELLED,
  OrderStatus.COMPLETED,
  OrderStatus.RETURNED,
];
const SYNC_BATCH_LIMIT = 10;
const BD_PHONE = /^01[3-9]\d{8}$/;

const bulkOrderSelect = {
  id: true,
  orderNo: true,
  shipName: true,
  shipPhone: true,
  shipAddress: true,
  shipDistrict: true,
  paymentMethod: true,
  dueAmount: true,
  address: {
    select: {
      fullName: true,
      phone: true,
      details: true,
      upazila: true,
      district: true,
      division: true,
    },
  },
  customer: { select: { name: true, phone: true } },
  shop: {
    select: {
      name: true,
      ownerName: true,
      phone: true,
      address: true,
      area: true,
      district: true,
    },
  },
  orderItems: { select: { quantity: true, titleSnapshot: true } },
  fulfillments: {
    select: {
      id: true,
      type: true,
      status: true,
    },
  },
} satisfies Prisma.OrderSelect;

type BulkOrder = Prisma.OrderGetPayload<{ select: typeof bulkOrderSelect }>;

const joinParts = (parts: (string | null | undefined)[]) =>
  parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(', ');

/** Builds the parcel recipient from what the order already holds. */
export function recipientFromOrder(order: BulkOrder) {
  const name =
    order.shipName ||
    order.address?.fullName ||
    order.customer?.name ||
    order.shop?.ownerName ||
    order.shop?.name ||
    '';
  const phone = (
    order.shipPhone ||
    order.address?.phone ||
    order.customer?.phone ||
    order.shop?.phone ||
    ''
  )
    .replace(/[\s-]/g, '')
    .replace(/^\+?88/, '');
  let address =
    order.shipAddress ||
    (order.address
      ? joinParts([
          order.address.details,
          order.address.upazila,
          order.address.district,
          order.address.division,
        ])
      : order.shop
        ? joinParts([order.shop.address, order.shop.area, order.shop.district])
        : '');
  if (
    order.shipDistrict &&
    !address.toLowerCase().includes(order.shipDistrict.toLowerCase())
  ) {
    address = joinParts([address, order.shipDistrict]);
  }
  const codAmount =
    order.paymentMethod === PaymentMethod.COD ? Number(order.dueAmount) : 0;
  const itemDescription = order.orderItems
    .map((item) => `${item.titleSnapshot} x${item.quantity}`)
    .join(', ')
    .slice(0, 250);

  const problems: string[] = [];
  if (name.trim().length < 2) problems.push('recipient name is missing');
  if (!BD_PHONE.test(phone)) problems.push('phone number is not valid');
  if (address.trim().length < 10) problems.push('address is too short');
  return {
    recipient: {
      recipientName: name.trim().slice(0, 100),
      recipientPhone: phone,
      recipientAddress: address.trim().slice(0, 220),
      codAmount: Math.max(0, Math.round(codAmount * 100) / 100),
      ...(itemDescription ? { itemDescription } : {}),
    },
    problems,
  };
}

@Injectable()
export class ShipmentsService {
  private readonly logger = new Logger(ShipmentsService.name);
  /** Orders being booked right now (stops double-clicks on one instance). */
  private readonly booking = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: CourierIntegrationsService,
    private readonly orders: OrderManagementService,
  ) {}

  private view(row: ShipmentRow) {
    return {
      ...row,
      label: this.integrations.label(row.provider),
      trackingUrl: trackingUrl(row.provider, row.trackingCode),
    };
  }

  async list(query: ShipmentsQueryDTO) {
    const { page, limit, skip, take } = pageSkip(query.page, query.limit);
    const search = query.search?.trim();
    const where: Prisma.ShipmentWhereInput = {
      ...(query.orderId ? { orderId: query.orderId } : {}),
      ...(query.provider ? { provider: query.provider } : {}),
      ...(search
        ? {
            OR: [
              { consignmentId: { contains: search, mode: 'insensitive' } },
              { trackingCode: { contains: search, mode: 'insensitive' } },
              { merchantRef: { contains: search, mode: 'insensitive' } },
              { recipientPhone: { contains: search } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.shipment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        select: shipmentSelect,
      }),
      this.prisma.shipment.count({ where }),
    ]);
    return {
      data: rows.map((row) => this.view(row)),
      meta: pageMeta(page, limit, total),
    };
  }

  async create(userId: string, input: CreateShipmentDTO) {
    if (this.booking.has(input.orderId)) {
      throw new ConflictException('This order is already being booked');
    }
    this.booking.add(input.orderId);
    try {
      return await this.book(userId, input);
    } finally {
      this.booking.delete(input.orderId);
    }
  }

  private async book(userId: string, input: CreateShipmentDTO) {
    const label = this.integrations.label(input.provider);
    const order = await this.prisma.order.findUnique({
      where: { id: input.orderId },
      select: {
        id: true,
        orderNo: true,
        status: true,
        deliveryStatus: true,
        paymentMethod: true,
        total: true,
        dueAmount: true,
        fulfillments: {
          select: {
            id: true,
            type: true,
            status: true,
            releaseDate: true,
            deliveryCharge: true,
            stockReserved: true,
            orderItems: {
              select: {
                quantity: true,
                titleSnapshot: true,
                lineTotal: true,
              },
            },
            shipments: {
              select: {
                id: true,
                provider: true,
                isCancelled: true,
                consignmentId: true,
                courierStatus: true,
              },
            },
          },
        },
        shipments: {
          select: { id: true, isCancelled: true, consignmentId: true },
        },
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (CLOSED_ORDER_STATUSES.includes(order.status)) {
      throw new BadRequestException(
        `A ${order.status.toLowerCase()} order cannot be sent to a courier`,
      );
    }
    const readyGroups = order.fulfillments.filter(
      (group) =>
        group.status === FulfillmentStatus.READY_TO_SHIP && group.stockReserved,
    );
    const fulfillment = input.fulfillmentId
      ? readyGroups.find((group) => group.id === input.fulfillmentId)
      : (readyGroups.find((group) => group.type === FulfillmentType.STANDARD) ??
        (readyGroups.length === 1 ? readyGroups[0] : undefined));
    if (!fulfillment) {
      throw new BadRequestException(
        'Select a fulfillment group that is ready to ship',
      );
    }
    const active = fulfillment.shipments.find(
      (shipment) =>
        !shipment.isCancelled &&
        mapCourierStatus(shipment.provider, shipment.courierStatus) !==
          DeliveryStatus.FAILED,
    );
    if (active) {
      throw new ConflictException(
        `This fulfillment already has a parcel (consignment ${active.consignmentId})`,
      );
    }

    // Couriers require a unique invoice per parcel; suffix re-bookings.
    const merchantRef = order.shipments.length
      ? `${order.orderNo}-${order.shipments.length + 1}`
      : order.orderNo;

    const groupAmount = fulfillment.orderItems
      .reduce((sum, item) => sum.plus(item.lineTotal), new Prisma.Decimal(0))
      .plus(fulfillment.deliveryCharge);
    let codAmount = new Prisma.Decimal(0);
    if (order.paymentMethod === PaymentMethod.COD) {
      codAmount =
        order.fulfillments.length === 1
          ? order.dueAmount
          : order.total.isZero()
            ? new Prisma.Decimal(0)
            : groupAmount
                .mul(order.dueAmount)
                .div(order.total)
                .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      if (codAmount.greaterThan(order.dueAmount)) {
        codAmount = order.dueAmount;
      }
    }

    let booked: {
      consignmentId: string;
      trackingCode?: string;
      status?: string;
      deliveryFee?: number;
    };
    try {
      if (input.provider === CourierProvider.STEADFAST) {
        const client = await this.integrations.steadfast();
        booked = await client.createOrder({
          invoice: merchantRef,
          recipientName: input.recipientName,
          recipientPhone: input.recipientPhone,
          recipientAddress: input.recipientAddress,
          codAmount: Number(codAmount),
          note: input.note,
          itemDescription: input.itemDescription,
          alternativePhone: input.alternativePhone,
        });
      } else {
        const settings = await this.integrations.pathaoSettings();
        const storeId = input.storeId ?? settings.storeId ?? undefined;
        if (!storeId) {
          throw new BadRequestException(
            'Choose a Pathao store (or set a default store in Courier Settings)',
          );
        }
        const quantity = fulfillment.orderItems.reduce(
          (sum, item) => sum + item.quantity,
          0,
        );
        booked = await this.integrations.withPathao((client) =>
          client.createOrder({
            storeId,
            merchantOrderId: merchantRef,
            recipientName: input.recipientName,
            recipientPhone: input.recipientPhone,
            recipientAddress: input.recipientAddress,
            recipientCity: input.cityId,
            recipientZone: input.zoneId,
            recipientArea: input.areaId,
            deliveryType: input.deliveryType ?? settings.deliveryType ?? 48,
            itemType: input.itemType ?? settings.itemType ?? 2,
            itemQuantity: input.itemQuantity ?? Math.max(1, quantity),
            itemWeight: input.itemWeight ?? settings.itemWeight ?? 0.5,
            amountToCollect: Number(codAmount),
            specialInstruction: input.note,
            itemDescription: input.itemDescription,
          }),
        );
      }
    } catch (error) {
      throw toHttpError(label, error);
    }

    // The parcel now exists at the courier: always record it.
    const shipment = await this.prisma.$transaction(async (transaction) => {
      const courier = await transaction.courier.upsert({
        where: { name: label },
        create: { name: label, isActive: true },
        update: {},
        select: { id: true },
      });
      await transaction.order.update({
        where: { id: order.id },
        data: {
          courierId: courier.id,
          trackingNo: booked.trackingCode ?? booked.consignmentId,
        },
      });
      return transaction.shipment.create({
        data: {
          orderId: order.id,
          fulfillmentId: fulfillment.id,
          provider: input.provider,
          merchantRef,
          consignmentId: booked.consignmentId,
          trackingCode: booked.trackingCode ?? null,
          courierStatus: booked.status ?? null,
          recipientName: input.recipientName,
          recipientPhone: input.recipientPhone,
          recipientAddress: input.recipientAddress,
          codAmount,
          deliveryFee:
            booked.deliveryFee !== undefined
              ? new Prisma.Decimal(booked.deliveryFee)
              : null,
          note: input.note ?? null,
          createdById: userId,
          lastSyncedAt: new Date(),
        },
        select: shipmentSelect,
      });
    });

    const orderView = await this.markReadyToShip(
      userId,
      order.id,
      `Booked with ${label} (consignment ${booked.consignmentId})`,
    );
    return { shipment: this.view(shipment), order: orderView };
  }

  /** Moves the order to PROCESSING / READY_TO_SHIP after booking. */
  private async markReadyToShip(userId: string, orderId: string, note: string) {
    const current = await this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { status: true, deliveryStatus: true },
    });
    if (current.deliveryStatus !== DeliveryStatus.NOT_DISPATCHED) {
      return this.orders.getById(orderId);
    }
    try {
      return await this.orders.updateStatus(userId, orderId, {
        ...(current.status !== OrderStatus.PROCESSING
          ? { status: OrderStatus.PROCESSING }
          : {}),
        deliveryStatus: DeliveryStatus.READY_TO_SHIP,
        note,
      });
    } catch (error) {
      // The parcel is booked either way; staff can fix the status by hand.
      this.logger.warn(
        `Booked parcel for order ${orderId} but could not update its status: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return this.orders.getById(orderId);
    }
  }

  private async fetchCourierStatus(row: {
    provider: CourierProvider;
    consignmentId: string;
  }) {
    const label = this.integrations.label(row.provider);
    try {
      if (row.provider === CourierProvider.STEADFAST) {
        const client = await this.integrations.steadfast();
        return await client.getStatus(row.consignmentId);
      }
      return await this.integrations.withPathao((client) =>
        client.getStatus(row.consignmentId),
      );
    } catch (error) {
      throw toHttpError(label, error);
    }
  }

  /** Pulls the latest courier status and applies it to the order. */
  /** `userId` null = system (webhook). */
  async sync(userId: string | null, shipmentId: string) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: {
        id: true,
        orderId: true,
        fulfillmentId: true,
        provider: true,
        consignmentId: true,
        codAmount: true,
        isCancelled: true,
      },
    });
    if (!shipment) throw new NotFoundException('Shipment not found');
    if (shipment.isCancelled) {
      throw new BadRequestException(
        'This parcel was cancelled or detached from the order',
      );
    }
    const label = this.integrations.label(shipment.provider);
    const courierStatus = await this.fetchCourierStatus(shipment);

    await this.prisma.shipment.update({
      where: { id: shipment.id },
      data: {
        ...(courierStatus ? { courierStatus } : {}),
        lastSyncedAt: new Date(),
      },
    });

    const applied: DeliveryStatus[] = [];
    const target = mapCourierStatus(shipment.provider, courierStatus);
    if (target) {
      if (target) {
        await this.orders.updateFulfillmentProgress(
          userId,
          shipment.orderId,
          shipment.fulfillmentId,
          target,
          `${label}: ${courierStatus}`,
          Number(shipment.codAmount),
        );
        applied.push(target);
      }
    }

    const row = await this.prisma.shipment.findUniqueOrThrow({
      where: { id: shipment.id },
      select: shipmentSelect,
    });
    return {
      shipment: this.view(row),
      courierStatus: courierStatus ?? null,
      applied,
      order: await this.orders.getById(shipment.orderId),
    };
  }

  /** Syncs open parcels (ready to ship / in transit), oldest-checked first. */
  async syncOpen(userId: string) {
    const open = await this.prisma.shipment.findMany({
      where: {
        isCancelled: false,
        order: {
          status: { notIn: CLOSED_ORDER_STATUSES },
        },
        fulfillment: {
          status: {
            in: [
              FulfillmentStatus.READY_TO_SHIP,
              FulfillmentStatus.IN_TRANSIT,
              FulfillmentStatus.FAILED,
            ],
          },
        },
      },
      orderBy: [{ lastSyncedAt: { sort: 'asc', nulls: 'first' } }],
      take: SYNC_BATCH_LIMIT,
      select: { id: true, merchantRef: true },
    });

    let updated = 0;
    const failed: { merchantRef: string; message: string }[] = [];
    for (const shipment of open) {
      try {
        const result = await this.sync(userId, shipment.id);
        if (result.applied.length) updated += 1;
      } catch (error) {
        failed.push({
          merchantRef: shipment.merchantRef,
          message: error instanceof Error ? error.message : 'Sync failed',
        });
      }
    }
    return {
      checked: open.length,
      updated,
      failed,
      hasMore: open.length === SYNC_BATCH_LIMIT,
    };
  }

  /**
   * Books several orders with one courier, one by one, using each order's
   * saved address. Failures are reported per order and do not stop the rest.
   */
  async bulkCreate(userId: string, input: BulkShipmentDTO) {
    const orderIds = [...new Set(input.orderIds)];
    const orders = await this.prisma.order.findMany({
      where: { id: { in: orderIds } },
      select: bulkOrderSelect,
    });
    const byId = new Map(orders.map((order) => [order.id, order]));

    const results: {
      orderId: string;
      orderNo: string | null;
      ok: boolean;
      consignmentId?: string;
      trackingCode?: string | null;
      codAmount?: number;
      message?: string;
    }[] = [];
    for (const orderId of orderIds) {
      const order = byId.get(orderId);
      if (!order) {
        results.push({
          orderId,
          orderNo: null,
          ok: false,
          message: 'Order not found',
        });
        continue;
      }
      const { recipient, problems } = recipientFromOrder(order);
      if (problems.length) {
        results.push({
          orderId,
          orderNo: order.orderNo,
          ok: false,
          message: `Open the order and book it by hand: ${problems.join(', ')}`,
        });
        continue;
      }
      try {
        const { shipment } = await this.create(userId, {
          orderId,
          provider: input.provider,
          ...recipient,
        });
        results.push({
          orderId,
          orderNo: order.orderNo,
          ok: true,
          consignmentId: shipment.consignmentId,
          trackingCode: shipment.trackingCode,
          codAmount: recipient.codAmount,
        });
      } catch (error) {
        results.push({
          orderId,
          orderNo: order.orderNo,
          ok: false,
          message: error instanceof Error ? error.message : 'Booking failed',
        });
      }
    }
    return {
      provider: input.provider,
      booked: results.filter((result) => result.ok).length,
      failed: results.filter((result) => !result.ok).length,
      results,
    };
  }

  /**
   * Handles a courier webhook as a signal only: the parcel's real status is
   * read back from the courier API, so a forged payload cannot change orders.
   */
  async handleWebhook(provider: CourierProvider, consignmentId: string) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { provider_consignmentId: { provider, consignmentId } },
      select: { id: true, isCancelled: true },
    });
    if (!shipment || shipment.isCancelled) return { handled: false };
    const result = await this.sync(null, shipment.id);
    return {
      handled: true,
      courierStatus: result.courierStatus,
      applied: result.applied,
    };
  }

  private async openParcel(shipmentId: string, action: string) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: shipmentId },
      select: {
        id: true,
        orderId: true,
        provider: true,
        consignmentId: true,
        isCancelled: true,
        order: { select: { status: true, deliveryStatus: true } },
        fulfillment: { select: { status: true } },
      },
    });
    if (!shipment) throw new NotFoundException('Shipment not found');
    if (shipment.isCancelled) {
      throw new BadRequestException('This parcel is already cancelled');
    }
    if (shipment.fulfillment.status !== FulfillmentStatus.READY_TO_SHIP) {
      throw new BadRequestException(
        `Only parcels that have not been picked up can be ${action}. After pickup, ask the courier for a return instead.`,
      );
    }
    return shipment;
  }

  /** Marks the parcel cancelled and frees the order for a new booking. */
  private async closeParcel(
    userId: string,
    shipment: Awaited<ReturnType<ShipmentsService['openParcel']>>,
    note: string,
    courierStatus?: string,
  ) {
    await this.prisma.$transaction(async (transaction) => {
      await transaction.shipment.update({
        where: { id: shipment.id },
        data: {
          isCancelled: true,
          ...(courierStatus ? { courierStatus } : {}),
          lastSyncedAt: new Date(),
        },
      });
      const otherActiveShipment = await transaction.shipment.findFirst({
        where: {
          orderId: shipment.orderId,
          id: { not: shipment.id },
          isCancelled: false,
        },
        orderBy: { createdAt: 'desc' },
        select: { trackingCode: true, consignmentId: true },
      });
      await transaction.order.update({
        where: { id: shipment.orderId },
        data: {
          trackingNo:
            otherActiveShipment?.trackingCode ??
            otherActiveShipment?.consignmentId ??
            null,
        },
      });
      await transaction.orderStatusHistory.create({
        data: {
          orderId: shipment.orderId,
          status: shipment.order.status,
          deliveryStatus: shipment.order.deliveryStatus,
          note,
          changedById: userId,
        },
      });
    });
  }

  private async parcelResult(shipmentId: string, orderId: string) {
    const row = await this.prisma.shipment.findUniqueOrThrow({
      where: { id: shipmentId },
      select: shipmentSelect,
    });
    return {
      shipment: this.view(row),
      order: await this.orders.getById(orderId),
    };
  }

  /**
   * Cancels a parcel before pickup. Pathao is cancelled through its API;
   * Steadfast has no cancel API, so staff cancel it in the Steadfast panel
   * and confirm here (`cancelledInPanel`). Optionally cancels the order too (restocks items).
   */
  async cancel(userId: string, shipmentId: string, input: CancelShipmentDTO) {
    const shipment = await this.openParcel(shipmentId, 'cancelled');
    const label = this.integrations.label(shipment.provider);

    // Pathao has a cancel API; it is skipped when staff already cancelled the
    // parcel in the Pathao panel (the API would refuse a second cancel).
    const viaApi =
      shipment.provider === CourierProvider.PATHAO && !input.cancelledInPanel;
    let courierStatus: string | undefined;
    if (viaApi) {
      await this.integrations.withPathao((client) =>
        client.cancelOrder(shipment.consignmentId),
      );
      courierStatus = 'Cancelled';
    } else if (!input.cancelledInPanel) {
      throw new BadRequestException(
        `${label} has no cancel API. Cancel consignment ${shipment.consignmentId} in the ${label} panel first, then confirm here.`,
      );
    }

    const reason = input.reason ? `: ${input.reason}` : '';
    const how = viaApi ? 'cancelled via API' : 'cancelled in courier panel';
    await this.closeParcel(
      userId,
      shipment,
      `${label} parcel ${shipment.consignmentId} ${how}${reason}`,
      courierStatus,
    );

    // The parcel is cancelled either way; an order that cannot be cancelled
    // (e.g. already closed) is reported, not thrown.
    let orderCancelled = false;
    let orderMessage: string | null = null;
    if (
      input.cancelOrder &&
      !CLOSED_ORDER_STATUSES.includes(shipment.order.status)
    ) {
      try {
        await this.orders.updateStatus(userId, shipment.orderId, {
          status: OrderStatus.CANCELLED,
          note: `Cancelled with ${label} parcel ${shipment.consignmentId}${reason}`,
        });
        orderCancelled = true;
      } catch (error) {
        orderMessage =
          error instanceof Error ? error.message : 'Could not cancel the order';
        this.logger.warn(
          `Cancelled parcel ${shipment.consignmentId} but not order ${shipment.orderId}: ${orderMessage}`,
        );
      }
    }

    return {
      ...(await this.parcelResult(shipment.id, shipment.orderId)),
      viaApi,
      orderCancelled,
      orderMessage,
    };
  }

  /**
   * Unlinks a parcel that was cancelled in the courier panel before pickup,
   * so the order can be booked again. Does not cancel anything at the courier.
   */
  async detach(userId: string, shipmentId: string) {
    const shipment = await this.openParcel(shipmentId, 'detached');
    const label = this.integrations.label(shipment.provider);
    await this.closeParcel(
      userId,
      shipment,
      `${label} parcel ${shipment.consignmentId} detached`,
    );
    return this.parcelResult(shipment.id, shipment.orderId);
  }
}
