/**
 * Delivery charge estimate from the merchant's own rate card. Used for
 * couriers without a price API (Steadfast). Rates are set by an admin.
 */
export type DeliveryZone = 'INSIDE_DHAKA' | 'SUB_DHAKA' | 'OUTSIDE_DHAKA';

export const DELIVERY_ZONES: DeliveryZone[] = [
  'INSIDE_DHAKA',
  'SUB_DHAKA',
  'OUTSIDE_DHAKA',
];

export interface RateCard {
  insideDhaka?: number | null;
  subDhaka?: number | null;
  outsideDhaka?: number | null;
  /** Weight covered by the base rate, in kg (default 1). */
  baseWeight?: number | null;
  /** Charge for each extra kg (or part of one) above the base weight. */
  extraPerKg?: number | null;
  /** COD charge as a percent of the collected amount. */
  codPercent?: number | null;
}

export interface RateEstimate {
  baseCharge: number;
  weightCharge: number;
  deliveryCharge: number;
  codCharge: number;
  totalCharge: number;
}

const money = (value: number) => Math.round(value * 100) / 100;

const ZONE_RATE: Record<DeliveryZone, keyof RateCard> = {
  INSIDE_DHAKA: 'insideDhaka',
  SUB_DHAKA: 'subDhaka',
  OUTSIDE_DHAKA: 'outsideDhaka',
};

/** The zone's rate, falling back to outside-Dhaka for an unset sub-Dhaka rate. */
export function zoneRate(card: RateCard, zone: DeliveryZone): number | null {
  const value = card[ZONE_RATE[zone]];
  if (typeof value === 'number' && value >= 0) return value;
  if (zone === 'SUB_DHAKA') return zoneRate(card, 'OUTSIDE_DHAKA');
  return null;
}

export function estimateFromRateCard(
  card: RateCard,
  input: { zone: DeliveryZone; weight: number; codAmount: number },
): RateEstimate | null {
  const baseCharge = zoneRate(card, input.zone);
  if (baseCharge === null) return null;
  const baseWeight =
    card.baseWeight && card.baseWeight > 0 ? card.baseWeight : 1;
  // Tiny tolerance so 1.0000001 kg is not billed as an extra kg.
  const extraKg = Math.max(0, Math.ceil(input.weight - baseWeight - 1e-9));
  const weightCharge = extraKg * (card.extraPerKg ?? 0);
  const codCharge =
    input.codAmount > 0 ? (input.codAmount * (card.codPercent ?? 0)) / 100 : 0;
  const deliveryCharge = baseCharge + weightCharge;
  return {
    baseCharge: money(baseCharge),
    weightCharge: money(weightCharge),
    deliveryCharge: money(deliveryCharge),
    codCharge: money(codCharge),
    totalCharge: money(deliveryCharge + codCharge),
  };
}

/**
 * Best guess of the zone from a free-text address. Only a default for the
 * dispatch form: staff can always change it.
 */
export function guessZone(address: string): DeliveryZone {
  const text = address.toLowerCase();
  const subDhaka =
    /\b(savar|ashulia|keraniganj|gazipur|tongi|narayanganj|fatullah|siddhirganj|dohar|nawabganj|dhamrai)\b|সাভার|আশুলিয়া|কেরানীগঞ্জ|গাজীপুর|টঙ্গী|নারায়ণগঞ্জ/;
  if (subDhaka.test(text)) return 'SUB_DHAKA';
  if (/\bdhaka\b|ঢাকা/.test(text)) return 'INSIDE_DHAKA';
  return 'OUTSIDE_DHAKA';
}
