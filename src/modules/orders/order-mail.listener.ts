import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { PaymentMethod } from '@prisma/client';
import { MailService } from '../../core/mail/mail.service';
import { mailTemplates } from '../../core/mail/mail.templates';
import { PrismaService } from '../../core/database/prisma.service';

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  [PaymentMethod.CASH]: 'নগদ',
  [PaymentMethod.COD]: 'ক্যাশ অন ডেলিভারি',
  [PaymentMethod.BKASH]: 'বিকাশ',
  [PaymentMethod.NAGAD]: 'নগদ (Nagad)',
  [PaymentMethod.BANK]: 'ব্যাংক',
};

const taka = (value: { toString(): string } | number) =>
  `৳${Number(value.toString()).toLocaleString('en-US', {
    maximumFractionDigits: 2,
  })}`;

/** Emails the customer an order confirmation after checkout. */
@Injectable()
export class OrderMailListener {
  private readonly logger = new Logger(OrderMailListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  @OnEvent('order.placed')
  async onOrderPlaced({ orderId }: { orderId: string }) {
    try {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: {
          id: true,
          orderNo: true,
          total: true,
          paymentMethod: true,
          shipName: true,
          shipAddress: true,
          shipDistrict: true,
          customer: { select: { name: true, email: true } },
          orderItems: {
            select: { titleSnapshot: true, quantity: true, lineTotal: true },
          },
        },
      });
      if (!order?.customer?.email) return;

      const address = [order.shipAddress, order.shipDistrict]
        .filter(Boolean)
        .join(', ');
      await this.mail.send(
        order.customer.email,
        mailTemplates.orderPlaced({
          name: order.shipName || order.customer.name,
          orderNo: order.orderNo,
          items: order.orderItems.map((item) => ({
            title: item.titleSnapshot,
            quantity: item.quantity,
            amount: taka(item.lineTotal),
          })),
          total: taka(order.total),
          paymentMethod: PAYMENT_LABELS[order.paymentMethod],
          address: address || null,
          orderUrl: this.mail.link(`/dashboard/my-orders/${order.id}`),
        }),
      );
    } catch (error) {
      // Never let a confirmation email affect the order itself.
      this.logger.warn(
        `Order confirmation for ${orderId} failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
