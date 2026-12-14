import { CourierProvider, DeliveryStatus } from '@prisma/client';

/**
 * Maps a courier's status to the delivery status we should move the order to.
 * `null` means "record it, but change nothing automatically": partial
 * deliveries, approval-pending states and unknown values need a person.
 * RETURNED is never set automatically because it puts stock back.
 */
export function mapCourierStatus(
  provider: CourierProvider,
  rawStatus: string | undefined | null,
): DeliveryStatus | null {
  if (!rawStatus) return null;
  const status = rawStatus
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_');

  if (provider === CourierProvider.STEADFAST) {
    switch (status) {
      case 'pending':
      case 'hold':
        return DeliveryStatus.IN_TRANSIT;
      case 'delivered':
        return DeliveryStatus.DELIVERED;
      case 'cancelled':
        return DeliveryStatus.FAILED;
      default:
        // in_review (booked, not picked up yet), partial_delivered,
        // *_approval_pending, unknown, exceptional, return stages.
        return null;
    }
  }

  // Pathao: slugs such as Pickup_Requested, Picked, In_Transit,
  // Assigned_for_Delivery, Delivered, Partial_Delivery, Delivery_Failed,
  // Return, Pickup_Cancelled. Values are not formally documented, so match
  // conservatively.
  if (status.includes('partial')) return null;
  if (status.startsWith('pickup') && !status.includes('cancel')) return null;
  if (status === 'delivered') return DeliveryStatus.DELIVERED;
  if (
    status.includes('cancel') ||
    status.includes('fail') ||
    status.includes('return')
  ) {
    return DeliveryStatus.FAILED;
  }
  if (
    status === 'picked' ||
    status.includes('transit') ||
    status.includes('hub') ||
    status.includes('sorting') ||
    status.includes('assigned_for_delivery') ||
    status.includes('hold')
  ) {
    return DeliveryStatus.IN_TRANSIT;
  }
  return null;
}

/** Forward-only path between delivery statuses, e.g. READY_TO_SHIP → IN_TRANSIT → DELIVERED. */
export function deliveryPath(
  from: DeliveryStatus,
  to: DeliveryStatus,
): DeliveryStatus[] {
  const steps: Partial<Record<DeliveryStatus, DeliveryStatus[]>> = {
    [DeliveryStatus.NOT_DISPATCHED]: [DeliveryStatus.READY_TO_SHIP],
    [DeliveryStatus.READY_TO_SHIP]: [DeliveryStatus.IN_TRANSIT],
    [DeliveryStatus.IN_TRANSIT]: [
      DeliveryStatus.DELIVERED,
      DeliveryStatus.FAILED,
    ],
    [DeliveryStatus.FAILED]: [DeliveryStatus.IN_TRANSIT],
  };
  if (from === to) return [];
  // Breadth-first search over the allowed forward moves.
  const queue: DeliveryStatus[][] = [[from]];
  const seen = new Set<DeliveryStatus>([from]);
  while (queue.length) {
    const path = queue.shift()!;
    for (const next of steps[path[path.length - 1]] ?? []) {
      if (seen.has(next)) continue;
      const nextPath = [...path, next];
      if (next === to) return nextPath.slice(1);
      seen.add(next);
      queue.push(nextPath);
    }
  }
  return [];
}

/** Customer-facing tracking links, where the courier offers one. */
export function trackingUrl(
  provider: CourierProvider,
  trackingCode: string | null | undefined,
): string | null {
  if (provider === CourierProvider.STEADFAST && trackingCode) {
    return `https://steadfast.com.bd/t/${encodeURIComponent(trackingCode)}`;
  }
  // Pathao has no documented public tracking URL; the consignment id is shown.
  return null;
}
