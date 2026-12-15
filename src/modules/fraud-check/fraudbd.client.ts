import {
  asNumber,
  asRecord,
  asString,
  CourierApiError,
  type CourierFetch,
  requestJson,
} from '../courier-integrations/providers/courier-http';

/** https://fraudbd.com/api-documentation */
export const FRAUDBD_BASE_URL = 'https://fraudbd.com';
const LABEL = 'FraudBD';

export type FraudRiskLevel = 'low' | 'medium' | 'high' | 'new';

export type FraudCourierStat = {
  /** pathao | steadfast | paperfly | redx | ... */
  key: string;
  name: string;
  logo: string | null;
  /** "delivery": counts below are real. "rating": Pathao's own customer rating. */
  type: 'delivery' | 'rating';
  total: number;
  success: number;
  cancel: number;
  successRate: number | null;
  /** Pathao rating only. */
  rating: string | null;
  riskLevel: string | null;
  message: string | null;
};

export type FraudCheckReport = {
  phone: string;
  total: number;
  success: number;
  cancel: number;
  /** Delivered ÷ (delivered + cancelled), 0–100, one decimal. */
  successRate: number;
  riskLevel: FraudRiskLevel;
  couriers: FraudCourierStat[];
};

const BD_MOBILE = /^01[3-9]\d{8}$/;

/**
 * Turns "+880 1712-345678", "8801712345678" or "01712345678" into
 * "01712345678". Returns null when it is not a Bangladeshi mobile number.
 */
export function normalizeBdPhone(input: unknown): string | null {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  let digits = String(input).replace(/\D/g, '');
  if (digits.startsWith('880')) digits = digits.slice(2);
  else if (digits.length === 10 && digits.startsWith('1'))
    digits = `0${digits}`;
  return BD_MOBILE.test(digits) ? digits : null;
}

function rate(success: number, cancel: number): number {
  const decided = success + cancel;
  return decided > 0 ? Math.round((success / decided) * 1000) / 10 : 0;
}

/**
 * Our own verdict from the courier history:
 *  - a "risky" rating from Pathao, or under 50% delivered → high
 *  - 50–80% delivered → medium, 80%+ → low
 *  - no delivered or cancelled parcels anywhere → new
 */
export function riskFrom(
  success: number,
  cancel: number,
  couriers: FraudCourierStat[],
): FraudRiskLevel {
  const flagged = couriers.some(
    (courier) =>
      courier.riskLevel === 'high' ||
      courier.riskLevel === 'very_high' ||
      courier.rating === 'risky_customer',
  );
  if (flagged) return 'high';
  if (success + cancel === 0) return 'new';
  const successRate = rate(success, cancel);
  if (successRate >= 80) return 'low';
  if (successRate >= 50) return 'medium';
  return 'high';
}

function count(value: unknown): number {
  const number = asNumber(value);
  return number && number > 0 ? Math.floor(number) : 0;
}

/** Normalises FraudBD's `data` object (Summaries + totalSummary). */
export function parseFraudReport(
  phone: string,
  data: unknown,
): FraudCheckReport {
  const summaries = asRecord(asRecord(data).Summaries);
  const couriers: FraudCourierStat[] = Object.entries(summaries).map(
    ([name, raw]) => {
      const item = asRecord(raw);
      const type = item.data_type === 'rating' ? 'rating' : 'delivery';
      const success = type === 'delivery' ? count(item.success) : 0;
      const cancel = type === 'delivery' ? count(item.cancel) : 0;
      const total =
        type === 'delivery' ? Math.max(count(item.total), success + cancel) : 0;
      return {
        key: name.toLowerCase(),
        name,
        logo: asString(item.logo) ?? null,
        type,
        total,
        success,
        cancel,
        successRate:
          type === 'delivery' && success + cancel > 0
            ? rate(success, cancel)
            : null,
        rating: asString(item.customer_rating) ?? null,
        riskLevel: asString(item.risk_level) ?? null,
        message: asString(item.message) ?? null,
      };
    },
  );

  const delivery = couriers.filter((courier) => courier.type === 'delivery');
  const success = delivery.reduce((sum, courier) => sum + courier.success, 0);
  const cancel = delivery.reduce((sum, courier) => sum + courier.cancel, 0);
  const total = delivery.reduce((sum, courier) => sum + courier.total, 0);
  return {
    phone,
    total,
    success,
    cancel,
    successRate: rate(success, cancel),
    riskLevel: riskFrom(success, cancel, couriers),
    couriers,
  };
}

/** Plain-language version of FraudBD's error messages. */
function explain(error: CourierApiError): CourierApiError {
  const text = error.message.toLowerCase();
  let message = error.message;
  if (text.includes('limit') && text.includes('daily'))
    message =
      'FraudBD daily check limit reached. Try again tomorrow or upgrade the FraudBD plan.';
  else if (
    error.status === 429 ||
    text.includes('rate limit') ||
    text.includes('too many')
  )
    message =
      'Too many FraudBD checks in a minute. Wait a moment and try again.';
  else if (text.includes('plan') || text.includes('subscription'))
    message = 'The FraudBD account has no active plan.';
  else if (text.includes('verif') && text.includes('email'))
    message = 'Verify the FraudBD account email first.';
  else if (
    error.status === 401 ||
    error.status === 403 ||
    text.includes('api key') ||
    text.includes('api_key') ||
    text.includes('unauthori')
  )
    message = 'FraudBD rejected the API key. Check it in Fraud Check settings.';
  else if (text.includes('phone'))
    message = 'Invalid phone number. Use an 11-digit number starting with 01.';
  return new CourierApiError(message, error.status);
}

export class FraudBdClient {
  constructor(
    private readonly apiKey: string,
    private readonly sandbox: boolean,
    private readonly fetcher: CourierFetch,
  ) {}

  private async post(path: string, body?: unknown) {
    let response: Record<string, unknown>;
    try {
      response = await requestJson(
        this.fetcher,
        LABEL,
        `${FRAUDBD_BASE_URL}${path}`,
        { method: 'POST', headers: { api_key: this.apiKey }, body: body ?? {} },
      );
    } catch (error) {
      throw error instanceof CourierApiError ? explain(error) : error;
    }
    // FraudBD can answer HTTP 200 with { status: false, message }.
    if (response.status === false) {
      throw explain(
        new CourierApiError(
          asString(response.message) || 'FraudBD request failed',
          200,
        ),
      );
    }
    return response;
  }

  /** Courier history across every courier FraudBD supports. */
  async check(phone: string): Promise<FraudCheckReport> {
    const path = this.sandbox
      ? '/api/sandbox/check-courier-info'
      : '/api/check-courier-info';
    const response = await this.post(path, { phone_number: phone });
    return parseFraudReport(phone, response.data);
  }

  /**
   * Confirms the key works. Sandbox has a free connection check; live mode
   * has none, so it spends one lookup on a fixed number.
   */
  async testConnection(): Promise<string> {
    if (this.sandbox) {
      const response = await this.post('/api/sandbox/check-api-connection');
      return asString(response.message) || 'Connected to FraudBD sandbox';
    }
    await this.check('01700000000');
    return 'Connected to FraudBD';
  }
}
