import {
  asNumber,
  asRecord,
  asString,
  CourierApiError,
  CourierFetch,
  defaultCourierFetch,
  requestJson,
} from './courier-http';

export const STEADFAST_BASE_URL = 'https://portal.packzy.com/api/v1';

export interface SteadfastCredentials {
  apiKey: string;
  secretKey: string;
}

export interface SteadfastOrderInput {
  invoice: string;
  recipientName: string;
  recipientPhone: string;
  recipientAddress: string;
  codAmount: number;
  note?: string;
  itemDescription?: string;
  alternativePhone?: string;
}

export interface SteadfastOrderResult {
  consignmentId: string;
  trackingCode?: string;
  status?: string;
  raw: Record<string, unknown>;
}

/**
 * Steadfast Courier (Packzy) merchant API.
 * Auth: `Api-Key` + `Secret-Key` headers. Docs: Steadfast merchant panel → API.
 */
export class SteadfastClient {
  private readonly label = 'Steadfast';

  constructor(
    private readonly credentials: SteadfastCredentials,
    private readonly fetcher: CourierFetch = defaultCourierFetch,
  ) {}

  private request(method: 'GET' | 'POST', path: string, body?: unknown) {
    return requestJson(
      this.fetcher,
      this.label,
      `${STEADFAST_BASE_URL}${path}`,
      {
        method,
        headers: {
          'Api-Key': this.credentials.apiKey,
          'Secret-Key': this.credentials.secretKey,
        },
        body,
      },
    );
  }

  /** Steadfast sometimes reports errors with HTTP 200 and `status != 200`. */
  private assertOk(body: Record<string, unknown>) {
    const status = asNumber(body.status);
    if (status !== undefined && status !== 200) {
      throw new CourierApiError(
        asString(body.message) || `Steadfast returned status ${status}`,
        status,
        body.errors,
      );
    }
  }

  async getBalance(): Promise<number> {
    const body = await this.request('GET', '/get_balance');
    this.assertOk(body);
    return asNumber(body.current_balance) ?? 0;
  }

  async createOrder(input: SteadfastOrderInput): Promise<SteadfastOrderResult> {
    const body = await this.request('POST', '/create_order', {
      invoice: input.invoice,
      recipient_name: input.recipientName,
      recipient_phone: input.recipientPhone,
      recipient_address: input.recipientAddress,
      cod_amount: input.codAmount,
      ...(input.note ? { note: input.note } : {}),
      ...(input.itemDescription
        ? { item_description: input.itemDescription }
        : {}),
      ...(input.alternativePhone
        ? { alternative_phone: input.alternativePhone }
        : {}),
    });
    this.assertOk(body);
    const consignment = asRecord(body.consignment);
    const consignmentId = asString(consignment.consignment_id);
    if (!consignmentId) {
      throw new CourierApiError(
        asString(body.message) || 'Steadfast did not return a consignment id',
        502,
      );
    }
    return {
      consignmentId,
      trackingCode: asString(consignment.tracking_code),
      status: asString(consignment.status),
      raw: body,
    };
  }

  async getStatus(consignmentId: string): Promise<string | undefined> {
    const body = await this.request(
      'GET',
      `/status_by_cid/${encodeURIComponent(consignmentId)}`,
    );
    this.assertOk(body);
    return asString(body.delivery_status);
  }
}
