import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CourierIntegration, CourierProvider, Prisma } from '@prisma/client';
import { createHash, timingSafeEqual } from 'crypto';
import { randomToken } from '../../common/utils/crypto';
import { SecretBox } from '../../common/utils/secret-box';
import { PrismaService } from '../../core/database/prisma.service';
import {
  CourierCredentialsDTO,
  CourierQuoteDTO,
  CourierSettingsDTO,
  UpdateCourierIntegrationDTO,
} from './dto/courier-integration.dto';
import {
  CourierApiError,
  CourierFetch,
  defaultCourierFetch,
} from './providers/courier-http';
import { PathaoClient, PathaoCredentials } from './providers/pathao.client';
import {
  DeliveryZone,
  estimateFromRateCard,
  guessZone,
  RateCard,
} from './providers/rate-table';
import {
  SteadfastClient,
  SteadfastCredentials,
} from './providers/steadfast.client';

type CredentialKey = keyof CourierCredentialsDTO;
type StoredCredentials = Partial<Record<CredentialKey, string>>;

export interface CourierSettings {
  storeId?: number | null;
  deliveryType?: number;
  itemType?: number;
  itemWeight?: number;
  rates?: RateCard;
}

export interface CourierQuote {
  provider: CourierProvider;
  label: string;
  /** PRICE_PLAN = asked the courier; RATE_CARD = our admin-set rates. */
  source: 'PRICE_PLAN' | 'RATE_CARD';
  /** False when the rate card has not been filled in yet. */
  configured: boolean;
  zone: DeliveryZone | null;
  zoneGuessed: boolean;
  weight: number;
  codAmount: number;
  deliveryCharge: number | null;
  codCharge: number | null;
  totalCharge: number | null;
  /** COD collected minus the courier's charges (negative: you pay). */
  merchantReceives: number | null;
  breakdown: { label: string; amount: number }[];
  message: string | null;
}

const ZONE_LABEL: Record<DeliveryZone, string> = {
  INSIDE_DHAKA: 'Inside Dhaka',
  SUB_DHAKA: 'Dhaka suburbs',
  OUTSIDE_DHAKA: 'Outside Dhaka',
};

const money = (value: number) => Math.round(value * 100) / 100;
const percentText = (rate: number) => `${Math.round(rate * 10_000) / 100}%`;

interface ProviderMeta {
  label: string;
  /** Credential fields, in display order; `secret` ones are never echoed. */
  fields: { key: CredentialKey; secret: boolean }[];
}

export const COURIER_PROVIDERS: Record<CourierProvider, ProviderMeta> = {
  [CourierProvider.STEADFAST]: {
    label: 'Steadfast',
    fields: [
      { key: 'apiKey', secret: false },
      { key: 'secretKey', secret: true },
    ],
  },
  [CourierProvider.PATHAO]: {
    label: 'Pathao',
    fields: [
      { key: 'clientId', secret: false },
      { key: 'clientSecret', secret: true },
      { key: 'username', secret: false },
      { key: 'password', secret: true },
    ],
  },
};

const PROVIDER_ORDER = [CourierProvider.STEADFAST, CourierProvider.PATHAO];

function maskValue(value: string, secret: boolean): string {
  if (secret) return '••••••••';
  if (value.includes('@')) {
    const [name, domain] = value.split('@');
    return `${name.slice(0, 2)}•••@${domain}`;
  }
  return value.length <= 4 ? '••••' : `••••${value.slice(-4)}`;
}

/** Maps courier failures to HTTP errors without ever returning 401 to our client. */
export function toHttpError(label: string, error: unknown): HttpException {
  if (error instanceof HttpException) return error;
  if (error instanceof CourierApiError) {
    if (error.status === 401 || error.status === 403) {
      return new BadRequestException(
        `${label} rejected the API credentials. Check them in Courier Settings.`,
      );
    }
    if (error.status >= 400 && error.status < 500) {
      return new BadRequestException(`${label}: ${error.message}`);
    }
    return new BadGatewayException(error.message);
  }
  return new BadGatewayException(`${label} request failed`);
}

@Injectable()
export class CourierIntegrationsService {
  private readonly logger = new Logger(CourierIntegrationsService.name);
  private readonly box: SecretBox;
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
  }

  label(provider: CourierProvider) {
    return COURIER_PROVIDERS[provider].label;
  }

  private readCredentials(row: CourierIntegration | null): StoredCredentials {
    if (!row?.credentials) return {};
    try {
      return this.box.decryptJson<StoredCredentials>(row.credentials);
    } catch {
      // Encryption key changed: treat as not configured.
      this.logger.warn(
        `Could not decrypt ${row.provider} credentials; re-enter them in Courier Settings`,
      );
      return {};
    }
  }

  private isComplete(provider: CourierProvider, creds: StoredCredentials) {
    return COURIER_PROVIDERS[provider].fields.every(
      (field) => !!creds[field.key],
    );
  }

  private settingsOf(row: CourierIntegration | null): CourierSettings {
    const value = row?.settings;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : {};
  }

  private toView(provider: CourierProvider, row: CourierIntegration | null) {
    const meta = COURIER_PROVIDERS[provider];
    const creds = this.readCredentials(row);
    return {
      provider,
      label: meta.label,
      isActive: row?.isActive ?? false,
      sandbox: row?.sandbox ?? false,
      configured: this.isComplete(provider, creds),
      credentials: meta.fields.map((field) => ({
        key: field.key,
        secret: field.secret,
        isSet: !!creds[field.key],
        hint: creds[field.key]
          ? maskValue(creds[field.key]!, field.secret)
          : null,
      })),
      settings: this.settingsOf(row),
      lastTestedAt: row?.lastTestedAt ?? null,
      lastTestOk: row?.lastTestOk ?? null,
      lastTestMessage: row?.lastTestMessage ?? null,
      webhook: {
        enabled: !!row?.webhookSecret,
        hint: this.webhookHint(row),
        lastReceivedAt: row?.lastWebhookAt ?? null,
      },
      updatedAt: row?.updatedAt ?? null,
    };
  }

  private find(provider: CourierProvider) {
    return this.prisma.courierIntegration.findUnique({ where: { provider } });
  }

  async list() {
    const rows = await this.prisma.courierIntegration.findMany();
    return PROVIDER_ORDER.map((provider) =>
      this.toView(
        provider,
        rows.find((row) => row.provider === provider) ?? null,
      ),
    );
  }

  async get(provider: CourierProvider) {
    return this.toView(provider, await this.find(provider));
  }

  async update(
    provider: CourierProvider,
    input: UpdateCourierIntegrationDTO,
    userId: string,
  ) {
    const meta = COURIER_PROVIDERS[provider];
    const row = await this.find(provider);
    const current = this.readCredentials(row);
    const allowed = new Set(meta.fields.map((field) => field.key));

    const next: StoredCredentials = { ...current };
    let credentialsChanged = false;
    for (const [key, value] of Object.entries(input.credentials ?? {}) as [
      CredentialKey,
      string | undefined,
    ][]) {
      if (value === undefined || value === '') continue; // blank keeps saved
      if (!allowed.has(key)) {
        throw new BadRequestException(`${key} is not used by ${meta.label}`);
      }
      if (next[key] !== value) {
        next[key] = value;
        credentialsChanged = true;
      }
    }

    const sandboxChanged =
      input.sandbox !== undefined && input.sandbox !== (row?.sandbox ?? false);
    const isActive = input.isActive ?? row?.isActive ?? false;
    if (isActive && !this.isComplete(provider, next)) {
      throw new BadRequestException(
        `Add all ${meta.label} credentials before activating it`,
      );
    }

    const settings = this.mergeSettings(this.settingsOf(row), input.settings);
    const resetConnection = credentialsChanged || sandboxChanged;
    const data = {
      isActive,
      ...(input.sandbox !== undefined ? { sandbox: input.sandbox } : {}),
      credentials: Object.keys(next).length ? this.box.encryptJson(next) : null,
      settings: settings as Prisma.InputJsonValue,
      updatedById: userId,
      ...(resetConnection
        ? {
            accessToken: null,
            accessTokenExpiresAt: null,
            lastTestedAt: null,
            lastTestOk: null,
            lastTestMessage: null,
          }
        : {}),
    };
    const saved = await this.prisma.courierIntegration.upsert({
      where: { provider },
      create: { provider, ...data },
      update: data,
    });
    return this.toView(provider, saved);
  }

  private mergeSettings(
    current: CourierSettings,
    input: CourierSettingsDTO | undefined,
  ): CourierSettings {
    if (!input) return current;
    const next: CourierSettings = { ...current };
    if (input.storeId !== undefined) next.storeId = input.storeId;
    if (input.deliveryType !== undefined)
      next.deliveryType = input.deliveryType;
    if (input.itemType !== undefined) next.itemType = input.itemType;
    if (input.itemWeight !== undefined) next.itemWeight = input.itemWeight;
    if (input.rates !== undefined) {
      const rates: RateCard = { ...(current.rates ?? {}) };
      for (const [key, value] of Object.entries(input.rates) as [
        keyof RateCard,
        number | null | undefined,
      ][]) {
        if (value !== undefined) rates[key] = value;
      }
      next.rates = rates;
    }
    return next;
  }

  async setStatus(
    provider: CourierProvider,
    isActive: boolean,
    userId: string,
  ) {
    return this.update(provider, { isActive }, userId);
  }

  /** Checks the saved credentials against the courier and records the result. */
  async test(provider: CourierProvider) {
    const row = await this.find(provider);
    const creds = this.readCredentials(row);
    const label = this.label(provider);
    if (!this.isComplete(provider, creds)) {
      throw new BadRequestException(`Save all ${label} credentials first`);
    }

    let ok = false;
    let message: string;
    let details: Record<string, unknown> = {};
    try {
      if (provider === CourierProvider.STEADFAST) {
        const balance = await this.steadfastFrom(creds).getBalance();
        details = { balance };
        message = `Connected. Current balance ৳${balance}`;
      } else {
        // Fresh token on purpose: proves the username/password still work.
        const client = this.pathaoFrom(row!, creds, true);
        const stores = await client.listStores();
        details = { stores };
        message = `Connected. ${stores.length} store(s) found`;
      }
      ok = true;
    } catch (error) {
      message =
        error instanceof CourierApiError
          ? error.status === 401 || error.status === 403
            ? `${label} rejected the credentials`
            : error.message
          : `${label} test failed`;
    }

    const saved = await this.prisma.courierIntegration.update({
      where: { provider },
      data: {
        lastTestedAt: new Date(),
        lastTestOk: ok,
        lastTestMessage: message,
      },
    });
    return { ok, message, details, integration: this.toView(provider, saved) };
  }

  /** Active couriers for the dispatch screen (no secrets). */
  async listActive() {
    const rows = await this.prisma.courierIntegration.findMany({
      where: { isActive: true },
    });
    return PROVIDER_ORDER.flatMap((provider) => {
      const row = rows.find((item) => item.provider === provider);
      if (!row || !this.isComplete(provider, this.readCredentials(row))) {
        return [];
      }
      return [
        {
          provider,
          label: this.label(provider),
          sandbox: row.sandbox,
          settings: this.settingsOf(row),
        },
      ];
    });
  }

  private async requireActive(provider: CourierProvider) {
    const row = await this.find(provider);
    const creds = this.readCredentials(row);
    if (!row?.isActive || !this.isComplete(provider, creds)) {
      throw new BadRequestException(
        `${this.label(provider)} is not active. An admin can enable it in Courier Settings.`,
      );
    }
    return { row, creds };
  }

  private steadfastFrom(creds: StoredCredentials) {
    return new SteadfastClient(creds as SteadfastCredentials, this.fetcher);
  }

  private pathaoFrom(
    row: CourierIntegration,
    creds: StoredCredentials,
    forceNewToken = false,
  ) {
    const client: PathaoClient = new PathaoClient(
      creds as PathaoCredentials,
      row.sandbox,
      () => getToken(),
      this.fetcher,
    );
    let fresh = forceNewToken;
    const getToken = async (): Promise<string> => {
      if (
        !fresh &&
        row.accessToken &&
        row.accessTokenExpiresAt &&
        row.accessTokenExpiresAt.getTime() > Date.now() + 60_000
      ) {
        try {
          return this.box.decrypt(row.accessToken);
        } catch {
          // fall through and issue a new token
        }
      }
      fresh = false;
      const token = await client.issueToken();
      const expiresAt = new Date(Date.now() + token.expiresIn * 1000);
      const encrypted = this.box.encrypt(token.accessToken);
      await this.prisma.courierIntegration.update({
        where: { provider: CourierProvider.PATHAO },
        data: { accessToken: encrypted, accessTokenExpiresAt: expiresAt },
      });
      row.accessToken = encrypted;
      row.accessTokenExpiresAt = expiresAt;
      return token.accessToken;
    };
    return client;
  }

  async steadfast() {
    const { creds } = await this.requireActive(CourierProvider.STEADFAST);
    return this.steadfastFrom(creds);
  }

  /**
   * Runs a Pathao call; if the cached token was revoked (401), issues a new
   * token and retries once.
   */
  async withPathao<T>(run: (client: PathaoClient) => Promise<T>): Promise<T> {
    const { row, creds } = await this.requireActive(CourierProvider.PATHAO);
    try {
      return await run(this.pathaoFrom(row, creds));
    } catch (error) {
      if (error instanceof CourierApiError && error.status === 401) {
        try {
          return await run(this.pathaoFrom(row, creds, true));
        } catch (retryError) {
          throw toHttpError('Pathao', retryError);
        }
      }
      throw toHttpError('Pathao', error);
    }
  }

  pathaoStores() {
    return this.withPathao((client) => client.listStores());
  }

  pathaoCities() {
    return this.withPathao((client) => client.listCities());
  }

  pathaoZones(cityId: number) {
    return this.withPathao((client) => client.listZones(cityId));
  }

  pathaoAreas(zoneId: number) {
    return this.withPathao((client) => client.listAreas(zoneId));
  }

  // ---- Webhooks ---------------------------------------------------------

  private readWebhookSecret(row: CourierIntegration | null): string | null {
    if (!row?.webhookSecret) return null;
    try {
      return this.box.decrypt(row.webhookSecret);
    } catch {
      return null;
    }
  }

  private webhookHint(row: CourierIntegration | null): string | null {
    const secret = this.readWebhookSecret(row);
    return secret ? `••••${secret.slice(-4)}` : null;
  }

  /**
   * Creates a new shared secret for incoming webhooks. The full value is
   * returned only here; the admin pastes it into the courier panel.
   */
  async rotateWebhookSecret(provider: CourierProvider, userId: string) {
    const secret = randomToken(24);
    const encrypted = this.box.encrypt(secret);
    const saved = await this.prisma.courierIntegration.upsert({
      where: { provider },
      create: { provider, webhookSecret: encrypted, updatedById: userId },
      update: { webhookSecret: encrypted, updatedById: userId },
    });
    return { secret, integration: this.toView(provider, saved) };
  }

  async disableWebhook(provider: CourierProvider, userId: string) {
    const saved = await this.prisma.courierIntegration.upsert({
      where: { provider },
      create: { provider, updatedById: userId },
      update: { webhookSecret: null, updatedById: userId },
    });
    return this.toView(provider, saved);
  }

  /** Constant-time check of the secret a courier sent with a webhook. */
  async verifyWebhook(
    provider: CourierProvider,
    presented: string | undefined,
  ): Promise<boolean> {
    if (!presented) return false;
    const secret = this.readWebhookSecret(await this.find(provider));
    if (!secret) return false;
    const digest = (value: string) =>
      createHash('sha256').update(value).digest();
    return timingSafeEqual(digest(presented.trim()), digest(secret));
  }

  async markWebhookReceived(provider: CourierProvider) {
    await this.prisma.courierIntegration.updateMany({
      where: { provider },
      data: { lastWebhookAt: new Date() },
    });
  }

  async pathaoSettings() {
    return this.settingsOf(await this.find(CourierProvider.PATHAO));
  }

  // ---- Delivery charge ---------------------------------------------------

  /**
   * What the courier will charge for a parcel. Pathao is asked through its
   * price-plan API; Steadfast has none, so the admin's rate card is used.
   */
  async quote(input: CourierQuoteDTO): Promise<CourierQuote> {
    return input.provider === CourierProvider.PATHAO
      ? this.pathaoQuote(input)
      : this.rateCardQuote(input);
  }

  private quoteResult(
    base: Pick<
      CourierQuote,
      'provider' | 'source' | 'zone' | 'zoneGuessed' | 'weight' | 'codAmount'
    >,
    charges: {
      deliveryCharge: number;
      codCharge: number;
      breakdown: CourierQuote['breakdown'];
    } | null,
    message: string | null = null,
  ): CourierQuote {
    const totalCharge = charges
      ? money(charges.deliveryCharge + charges.codCharge)
      : null;
    return {
      ...base,
      label: this.label(base.provider),
      configured: !!charges,
      deliveryCharge: charges ? money(charges.deliveryCharge) : null,
      codCharge: charges ? money(charges.codCharge) : null,
      totalCharge,
      merchantReceives:
        totalCharge === null ? null : money(base.codAmount - totalCharge),
      breakdown: charges?.breakdown ?? [],
      message,
    };
  }

  private async pathaoQuote(input: CourierQuoteDTO): Promise<CourierQuote> {
    const settings = await this.pathaoSettings();
    const storeId = input.storeId ?? settings.storeId ?? undefined;
    if (!storeId) {
      throw new BadRequestException(
        'Choose a Pathao store (or set a default store in Courier Settings)',
      );
    }
    if (!input.cityId || !input.zoneId) {
      throw new BadRequestException(
        "Choose the city and zone to see Pathao's delivery charge",
      );
    }
    // Pathao bills 0.5 kg as its smallest weight.
    const weight = Math.max(
      0.5,
      input.itemWeight ?? settings.itemWeight ?? 0.5,
    );
    const plan = await this.withPathao((client) =>
      client.priceQuote({
        storeId,
        itemType: input.itemType ?? settings.itemType ?? 2,
        deliveryType: input.deliveryType ?? settings.deliveryType ?? 48,
        itemWeight: weight,
        recipientCity: input.cityId!,
        recipientZone: input.zoneId!,
      }),
    );
    const discount = plan.discount + plan.promoDiscount;
    const codCharge = input.codAmount * plan.codRate;
    const breakdown: CourierQuote['breakdown'] = [
      { label: `Delivery (${weight} kg)`, amount: money(plan.price) },
    ];
    if (discount > 0) {
      breakdown.push({ label: 'Discount', amount: -money(discount) });
    }
    if (plan.additionalCharge > 0) {
      breakdown.push({
        label: 'Additional charge',
        amount: money(plan.additionalCharge),
      });
    }
    if (plan.codRate > 0 && input.codAmount > 0) {
      breakdown.push({
        label: `COD charge (${percentText(plan.codRate)})`,
        amount: money(codCharge),
      });
    }
    return this.quoteResult(
      {
        provider: CourierProvider.PATHAO,
        source: 'PRICE_PLAN',
        zone: null,
        zoneGuessed: false,
        weight,
        codAmount: input.codAmount,
      },
      { deliveryCharge: plan.finalPrice, codCharge, breakdown },
    );
  }

  private async rateCardQuote(input: CourierQuoteDTO): Promise<CourierQuote> {
    const row = await this.find(input.provider);
    const card = this.settingsOf(row).rates ?? {};
    const zone = input.zone ?? guessZone(input.address ?? '');
    const weight = input.itemWeight ?? 0.5;
    const base = {
      provider: input.provider,
      source: 'RATE_CARD' as const,
      zone,
      zoneGuessed: !input.zone,
      weight,
      codAmount: input.codAmount,
    };
    const estimate = estimateFromRateCard(card, {
      zone,
      weight,
      codAmount: input.codAmount,
    });
    if (!estimate) {
      return this.quoteResult(
        base,
        null,
        `Add your ${this.label(input.provider)} rates in Courier Settings to see the charge`,
      );
    }
    const baseWeight =
      card.baseWeight && card.baseWeight > 0 ? card.baseWeight : 1;
    const breakdown: CourierQuote['breakdown'] = [
      {
        label: `${ZONE_LABEL[zone]} (up to ${baseWeight} kg)`,
        amount: estimate.baseCharge,
      },
    ];
    if (estimate.weightCharge > 0) {
      breakdown.push({ label: 'Extra weight', amount: estimate.weightCharge });
    }
    if (estimate.codCharge > 0) {
      breakdown.push({
        label: `COD charge (${card.codPercent ?? 0}%)`,
        amount: estimate.codCharge,
      });
    }
    return this.quoteResult(base, {
      deliveryCharge: estimate.deliveryCharge,
      codCharge: estimate.codCharge,
      breakdown,
    });
  }
}
