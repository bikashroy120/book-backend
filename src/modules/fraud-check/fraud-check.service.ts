import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FraudCheckResult, FraudCheckSettings, Prisma } from '@prisma/client';
import { SecretBox } from '../../common/utils/secret-box';
import { PrismaService } from '../../core/database/prisma.service';
import {
  CourierApiError,
  type CourierFetch,
  defaultCourierFetch,
} from '../courier-integrations/providers/courier-http';
import { UpdateFraudCheckSettingsDTO } from './dto/fraud-check.dto';
import {
  type FraudCheckReport,
  type FraudCourierStat,
  type FraudRiskLevel,
  FraudBdClient,
  normalizeBdPhone,
} from './fraudbd.client';

const SETTINGS_ID = 'fraudbd';
const DEFAULT_CACHE_HOURS = 24;
/** "Check again" inside this window returns the saved result (no API call). */
const MIN_REFRESH_MS = 60_000;
const NOT_SET_UP =
  'Fraud check is not set up. An admin can add the FraudBD API key in Settings → Fraud Check.';

export type FraudCheckView = FraudCheckReport & {
  checkedAt: Date;
  sandbox: boolean;
  /** True when the saved result was returned instead of calling FraudBD. */
  cached: boolean;
};

type ActiveConfig = { apiKey: string; sandbox: boolean; cacheHours: number };

function toApiError(error: unknown): Error {
  if (!(error instanceof CourierApiError)) return error as Error;
  if (error.status === 429)
    return new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
  // Never forward FraudBD's 401/403: the dashboard would read it as our own
  // session expiring.
  return new BadGatewayException(error.message);
}

@Injectable()
export class FraudCheckService {
  private readonly logger = new Logger(FraudCheckService.name);
  private readonly box: SecretBox;
  private readonly envApiKey: string | undefined;
  /** Replaceable in tests. */
  fetcher: CourierFetch = defaultCourierFetch;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.box = new SecretBox(
      config.get<string>('COURIER_ENCRYPTION_KEY') ||
        config.getOrThrow<string>('ACCESS_TOKEN_SECRET'),
    );
    this.envApiKey = config.get<string>('FRAUDBD_API_KEY')?.trim() || undefined;
  }

  // ---- Settings (admin) ------------------------------------------------

  private loadSettings() {
    return this.prisma.fraudCheckSettings.findUnique({
      where: { id: SETTINGS_ID },
    });
  }

  private savedKey(row: FraudCheckSettings | null): string | undefined {
    if (!row?.apiKey) return undefined;
    try {
      return this.box.decrypt(row.apiKey);
    } catch {
      this.logger.warn(
        'Could not decrypt the FraudBD API key; re-enter it in Settings',
      );
      return undefined;
    }
  }

  private keyOf(row: FraudCheckSettings | null) {
    const saved = this.savedKey(row);
    if (saved) return { key: saved, source: 'database' as const };
    if (this.envApiKey) return { key: this.envApiKey, source: 'env' as const };
    return { key: undefined, source: null };
  }

  /** With no saved row, a FRAUDBD_API_KEY env var switches the check on. */
  private activeConfig(row: FraudCheckSettings | null): ActiveConfig | null {
    const { key } = this.keyOf(row);
    const isActive = row ? row.isActive : !!this.envApiKey;
    if (!isActive || !key) return null;
    return {
      apiKey: key,
      sandbox: row?.sandbox ?? false,
      cacheHours: row?.cacheHours ?? DEFAULT_CACHE_HOURS,
    };
  }

  private toSettingsView(row: FraudCheckSettings | null) {
    const { key, source } = this.keyOf(row);
    return {
      provider: 'FraudBD',
      isActive: row ? row.isActive : !!this.envApiKey,
      enabled: !!this.activeConfig(row),
      sandbox: row?.sandbox ?? false,
      cacheHours: row?.cacheHours ?? DEFAULT_CACHE_HOURS,
      hasApiKey: !!key,
      keySource: source,
      keyHint: key ? `••••${key.slice(-4)}` : null,
      lastTestedAt: row?.lastTestedAt ?? null,
      lastTestOk: row?.lastTestOk ?? null,
      lastTestMessage: row?.lastTestMessage ?? null,
    };
  }

  async getSettings() {
    return this.toSettingsView(await this.loadSettings());
  }

  /** Whether staff can run checks (no secrets). */
  async status() {
    const row = await this.loadSettings();
    return {
      enabled: !!this.activeConfig(row),
      sandbox: row?.sandbox ?? false,
    };
  }

  async updateSettings(dto: UpdateFraudCheckSettingsDTO, userId: string) {
    const current = await this.loadSettings();
    const data: Prisma.FraudCheckSettingsUncheckedUpdateInput = {
      updatedById: userId,
    };
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.sandbox !== undefined) data.sandbox = dto.sandbox;
    if (dto.cacheHours !== undefined) data.cacheHours = dto.cacheHours;
    if (dto.clearApiKey) data.apiKey = null;
    else if (dto.apiKey) data.apiKey = this.box.encrypt(dto.apiKey);

    const keyChanged = !!dto.clearApiKey || !!dto.apiKey;
    const modeChanged =
      dto.sandbox !== undefined && dto.sandbox !== (current?.sandbox ?? false);
    if (keyChanged || modeChanged) {
      data.lastTestedAt = null;
      data.lastTestOk = null;
      data.lastTestMessage = null;
    }

    const row = await this.prisma.fraudCheckSettings.upsert({
      where: { id: SETTINGS_ID },
      create: {
        id: SETTINGS_ID,
        isActive: dto.isActive ?? true,
        sandbox: dto.sandbox ?? false,
        cacheHours: dto.cacheHours ?? DEFAULT_CACHE_HOURS,
        apiKey:
          !dto.clearApiKey && dto.apiKey ? this.box.encrypt(dto.apiKey) : null,
        updatedById: userId,
      },
      update: data,
    });
    return this.toSettingsView(row);
  }

  async testConnection(userId: string) {
    const row = await this.loadSettings();
    const { key } = this.keyOf(row);
    if (!key) throw new BadRequestException('Add the FraudBD API key first');
    const sandbox = row?.sandbox ?? false;

    let ok = true;
    let message: string;
    try {
      message = await new FraudBdClient(
        key,
        sandbox,
        this.fetcher,
      ).testConnection();
    } catch (error) {
      if (!(error instanceof CourierApiError)) throw error;
      ok = false;
      message = error.message;
    }

    const saved = await this.prisma.fraudCheckSettings.upsert({
      where: { id: SETTINGS_ID },
      create: {
        id: SETTINGS_ID,
        isActive: !!this.envApiKey,
        sandbox,
        lastTestedAt: new Date(),
        lastTestOk: ok,
        lastTestMessage: message.slice(0, 300),
        updatedById: userId,
      },
      update: {
        lastTestedAt: new Date(),
        lastTestOk: ok,
        lastTestMessage: message.slice(0, 300),
      },
    });
    return { ok, message, settings: this.toSettingsView(saved) };
  }

  // ---- Checks (staff) --------------------------------------------------

  private toView(row: FraudCheckResult, cached: boolean): FraudCheckView {
    return {
      phone: row.phone,
      total: row.total,
      success: row.success,
      cancel: row.cancel,
      successRate: row.successRate,
      riskLevel: row.riskLevel as FraudRiskLevel,
      couriers: Array.isArray(row.couriers)
        ? (row.couriers as unknown as FraudCourierStat[])
        : [],
      checkedAt: row.checkedAt,
      sandbox: row.sandbox,
      cached,
    };
  }

  /**
   * Courier history for one phone. Uses the saved result while it is fresh
   * (Settings → cache hours); `refresh` forces a new FraudBD lookup.
   */
  async check(
    phoneInput: string,
    userId: string,
    refresh = false,
  ): Promise<FraudCheckView> {
    const phone = normalizeBdPhone(phoneInput);
    if (!phone)
      throw new BadRequestException(
        'Enter a valid Bangladeshi mobile number (11 digits, starting with 01)',
      );

    const config = this.activeConfig(await this.loadSettings());
    const saved = await this.prisma.fraudCheckResult.findUnique({
      where: { phone },
    });
    if (!config) {
      // Keep showing what we already know, but no new lookups.
      if (saved && !refresh) return this.toView(saved, true);
      throw new ServiceUnavailableException(NOT_SET_UP);
    }

    if (saved && saved.sandbox === config.sandbox) {
      const age = Date.now() - saved.checkedAt.getTime();
      const fresh = age < config.cacheHours * 3_600_000;
      if ((fresh && !refresh) || age < MIN_REFRESH_MS)
        return this.toView(saved, true);
    }

    let report: FraudCheckReport;
    try {
      report = await new FraudBdClient(
        config.apiKey,
        config.sandbox,
        this.fetcher,
      ).check(phone);
    } catch (error) {
      throw toApiError(error);
    }

    const values = {
      total: report.total,
      success: report.success,
      cancel: report.cancel,
      successRate: report.successRate,
      riskLevel: report.riskLevel,
      sandbox: config.sandbox,
      couriers: report.couriers as unknown as Prisma.InputJsonValue,
      checkedAt: new Date(),
      checkedById: userId,
    };
    const row = await this.prisma.fraudCheckResult.upsert({
      where: { phone },
      create: { phone, ...values },
      update: values,
    });
    return this.toView(row, false);
  }

  /** The phone a courier would call: shipping phone, then address, then account. */
  private orderPhone(order: {
    shipPhone: string | null;
    address: { phone: string } | null;
    customer: { phone: string | null } | null;
  }): string | null {
    for (const candidate of [
      order.shipPhone,
      order.address?.phone,
      order.customer?.phone,
    ]) {
      const phone = normalizeBdPhone(candidate);
      if (phone) return phone;
    }
    return null;
  }

  private findOrders(ids: string[]) {
    return this.prisma.order.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        orderNo: true,
        shipPhone: true,
        address: { select: { phone: true } },
        customer: { select: { phone: true } },
      },
    });
  }

  async checkOrder(orderId: string, userId: string, refresh = false) {
    const [order] = await this.findOrders([orderId]);
    if (!order) throw new NotFoundException('Order not found');
    const phone = this.orderPhone(order);
    if (!phone)
      throw new BadRequestException(
        'This order has no valid Bangladeshi mobile number to check',
      );
    return {
      orderId: order.id,
      orderNo: order.orderNo,
      ...(await this.check(phone, userId, refresh)),
    };
  }

  /** Saved full reports for phones (no FraudBD call). */
  async lookupPhones(input: string[]) {
    const phones = [
      ...new Set(input.map(normalizeBdPhone).filter((p) => p !== null)),
    ];
    const rows = phones.length
      ? await this.prisma.fraudCheckResult.findMany({
          where: { phone: { in: phones } },
        })
      : [];
    return {
      enabled: (await this.status()).enabled,
      results: Object.fromEntries(
        rows.map((row) => [row.phone, this.toView(row, true)]),
      ),
    };
  }

  /**
   * Saved results for a page of orders, for the badges in the order list.
   * Never calls FraudBD.
   */
  async lookupOrders(orderIds: string[]) {
    const orders = await this.findOrders([...new Set(orderIds)]);
    const phoneOf = new Map(
      orders.map((order) => [order.id, this.orderPhone(order)]),
    );
    const phones = [
      ...new Set([...phoneOf.values()].filter((p) => p !== null)),
    ];
    const rows = phones.length
      ? await this.prisma.fraudCheckResult.findMany({
          where: { phone: { in: phones } },
        })
      : [];
    const byPhone = new Map(rows.map((row) => [row.phone, row]));

    const results: Record<
      string,
      {
        phone: string | null;
        riskLevel: FraudRiskLevel;
        successRate: number;
        total: number;
        checkedAt: Date;
      } | null
    > = {};
    for (const order of orders) {
      const phone = phoneOf.get(order.id) ?? null;
      const row = phone ? byPhone.get(phone) : undefined;
      results[order.id] = row
        ? {
            phone,
            riskLevel: row.riskLevel as FraudRiskLevel,
            successRate: row.successRate,
            total: row.total,
            checkedAt: row.checkedAt,
          }
        : null;
    }
    return { enabled: (await this.status()).enabled, results };
  }
}
