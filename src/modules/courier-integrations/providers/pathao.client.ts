import {
  asNumber,
  asRecord,
  asString,
  CourierApiError,
  CourierFetch,
  defaultCourierFetch,
  requestJson,
} from './courier-http';

export const PATHAO_BASE_URL = 'https://api-hermes.pathao.com';
export const PATHAO_SANDBOX_BASE_URL = 'https://courier-api-sandbox.pathao.com';

export interface PathaoCredentials {
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
}

export interface PathaoToken {
  accessToken: string;
  expiresIn: number;
}

export interface PathaoOption {
  id: number;
  name: string;
}

export interface PathaoStore extends PathaoOption {
  address?: string;
  isDefault: boolean;
}

export interface PathaoOrderInput {
  storeId: number;
  merchantOrderId: string;
  recipientName: string;
  recipientPhone: string;
  recipientAddress: string;
  recipientCity?: number;
  recipientZone?: number;
  recipientArea?: number;
  deliveryType: number; // 48 normal, 12 on-demand
  itemType: number; // 1 document, 2 parcel
  itemQuantity: number;
  itemWeight: number; // kg
  amountToCollect: number;
  specialInstruction?: string;
  itemDescription?: string;
}

export interface PathaoOrderResult {
  consignmentId: string;
  status?: string;
  deliveryFee?: number;
  raw: Record<string, unknown>;
}

export interface PathaoPriceInput {
  storeId: number;
  itemType: number;
  deliveryType: number;
  itemWeight: number;
  recipientCity: number;
  recipientZone: number;
}

export interface PathaoPriceResult {
  price: number;
  discount: number;
  promoDiscount: number;
  additionalCharge: number;
  finalPrice: number;
  codEnabled: boolean;
  /** COD charge as a fraction of the collected amount (0.01 = 1%). */
  codRate: number;
  planId?: number;
}

/**
 * Pathao SDKs disagree on whether `cod_percentage` is a fraction (0.01) or a
 * percent (1). Pathao's COD charge is around 1%, so values under 0.5 are read
 * as fractions and anything larger as a percent.
 */
export function codRateFrom(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return 0;
  return value < 0.5 ? value : value / 100;
}

/** Pathao lists come back as `data.data` (paginated) or `data` arrays. */
function listFrom(body: Record<string, unknown>): Record<string, unknown>[] {
  const data = body.data;
  const nested = asRecord(data).data;
  const list = Array.isArray(nested) ? nested : Array.isArray(data) ? data : [];
  return list.map(asRecord);
}

function options(
  body: Record<string, unknown>,
  idKey: string,
  nameKey: string,
): PathaoOption[] {
  return listFrom(body)
    .map((item) => ({
      id: asNumber(item[idKey]) ?? NaN,
      name: asString(item[nameKey]) ?? '',
    }))
    .filter((item) => Number.isFinite(item.id) && item.name);
}

/**
 * Pathao Courier merchant API ("Aladdin" v1). OAuth2 password grant; every
 * call after issue-token sends `Authorization: Bearer <token>`.
 */
export class PathaoClient {
  private readonly label = 'Pathao';
  private readonly baseUrl: string;

  constructor(
    private readonly credentials: PathaoCredentials,
    sandbox: boolean,
    /** Supplies a valid access token (cached by the caller). */
    private readonly getToken: () => Promise<string>,
    private readonly fetcher: CourierFetch = defaultCourierFetch,
  ) {
    this.baseUrl = sandbox ? PATHAO_SANDBOX_BASE_URL : PATHAO_BASE_URL;
  }

  async issueToken(): Promise<PathaoToken> {
    const body = await requestJson(
      this.fetcher,
      this.label,
      `${this.baseUrl}/aladdin/api/v1/issue-token`,
      {
        method: 'POST',
        body: {
          client_id: this.credentials.clientId,
          client_secret: this.credentials.clientSecret,
          username: this.credentials.username,
          password: this.credentials.password,
          grant_type: 'password',
        },
      },
    );
    const accessToken = asString(body.access_token);
    if (!accessToken) {
      throw new CourierApiError(
        asString(body.message) || 'Pathao did not return an access token',
        401,
      );
    }
    return { accessToken, expiresIn: asNumber(body.expires_in) ?? 3600 };
  }

  private async request(method: 'GET' | 'POST', path: string, body?: unknown) {
    const token = await this.getToken();
    return requestJson(this.fetcher, this.label, `${this.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}` },
      body,
    });
  }

  async listStores(): Promise<PathaoStore[]> {
    const body = await this.request('GET', '/aladdin/api/v1/stores');
    return listFrom(body)
      .map((item) => ({
        id: asNumber(item.store_id) ?? NaN,
        name: asString(item.store_name) ?? '',
        address: asString(item.store_address),
        isDefault:
          item.is_default_store === true || item.is_default_store === 1,
      }))
      .filter((store) => Number.isFinite(store.id) && store.name);
  }

  async listCities(): Promise<PathaoOption[]> {
    const body = await this.request(
      'GET',
      '/aladdin/api/v1/countries/1/city-list',
    );
    return options(body, 'city_id', 'city_name');
  }

  async listZones(cityId: number): Promise<PathaoOption[]> {
    const body = await this.request(
      'GET',
      `/aladdin/api/v1/cities/${cityId}/zone-list`,
    );
    return options(body, 'zone_id', 'zone_name');
  }

  async listAreas(zoneId: number): Promise<PathaoOption[]> {
    const body = await this.request(
      'GET',
      `/aladdin/api/v1/zones/${zoneId}/area-list`,
    );
    return options(body, 'area_id', 'area_name');
  }

  async createOrder(input: PathaoOrderInput): Promise<PathaoOrderResult> {
    const body = await this.request('POST', '/aladdin/api/v1/orders', {
      store_id: input.storeId,
      merchant_order_id: input.merchantOrderId,
      recipient_name: input.recipientName,
      recipient_phone: input.recipientPhone,
      recipient_address: input.recipientAddress,
      ...(input.recipientCity ? { recipient_city: input.recipientCity } : {}),
      ...(input.recipientZone ? { recipient_zone: input.recipientZone } : {}),
      ...(input.recipientArea ? { recipient_area: input.recipientArea } : {}),
      delivery_type: input.deliveryType,
      item_type: input.itemType,
      item_quantity: input.itemQuantity,
      item_weight: input.itemWeight,
      amount_to_collect: input.amountToCollect,
      ...(input.specialInstruction
        ? { special_instruction: input.specialInstruction }
        : {}),
      ...(input.itemDescription
        ? { item_description: input.itemDescription }
        : {}),
    });
    const data = asRecord(body.data);
    const consignmentId = asString(data.consignment_id);
    if (!consignmentId) {
      throw new CourierApiError(
        asString(body.message) || 'Pathao did not return a consignment id',
        502,
      );
    }
    return {
      consignmentId,
      status: asString(data.order_status),
      deliveryFee: asNumber(data.delivery_fee),
      raw: body,
    };
  }

  /**
   * Cancels a parcel. Pathao only accepts this before the rider picks it up;
   * later the courier answers with an error message that we pass on.
   */
  async cancelOrder(consignmentId: string): Promise<string | undefined> {
    const body = await this.request(
      'POST',
      `/aladdin/api/v1/orders/${encodeURIComponent(consignmentId)}/cancel`,
      {},
    );
    return asString(body.message);
  }

  /** Delivery charge for a parcel, from the merchant's price plan. */
  async priceQuote(input: PathaoPriceInput): Promise<PathaoPriceResult> {
    const body = await this.request(
      'POST',
      '/aladdin/api/v1/merchant/price-plan',
      {
        store_id: input.storeId,
        item_type: input.itemType,
        delivery_type: input.deliveryType,
        item_weight: input.itemWeight,
        recipient_city: input.recipientCity,
        recipient_zone: input.recipientZone,
      },
    );
    const data = asRecord(body.data);
    const price = asNumber(data.price);
    if (price === undefined) {
      throw new CourierApiError(
        asString(body.message) || 'Pathao did not return a price',
        502,
      );
    }
    const discount = asNumber(data.discount) ?? 0;
    const promoDiscount = asNumber(data.promo_discount) ?? 0;
    const additionalCharge = asNumber(data.additional_charge) ?? 0;
    const codEnabled =
      data.cod_enabled === true ||
      data.cod_enabled === 1 ||
      data.cod_enabled === '1';
    return {
      price,
      discount,
      promoDiscount,
      additionalCharge,
      finalPrice:
        asNumber(data.final_price) ??
        price - discount - promoDiscount + additionalCharge,
      codEnabled,
      codRate: codEnabled ? codRateFrom(asNumber(data.cod_percentage)) : 0,
      planId: asNumber(data.plan_id),
    };
  }

  async getStatus(consignmentId: string): Promise<string | undefined> {
    const path = `/aladdin/api/v1/orders/${encodeURIComponent(consignmentId)}`;
    let body: Record<string, unknown>;
    try {
      body = await this.request('GET', path);
    } catch (error) {
      // Some API versions expose the short-info route only.
      if (error instanceof CourierApiError && error.status === 404) {
        body = await this.request('GET', `${path}/info`);
      } else {
        throw error;
      }
    }
    const data = asRecord(asRecord(body.data).data ?? body.data);
    return asString(data.order_status_slug) ?? asString(data.order_status);
  }
}
