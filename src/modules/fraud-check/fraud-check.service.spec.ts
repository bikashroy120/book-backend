import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { FraudCheckResult, FraudCheckSettings } from '@prisma/client';
import type { PrismaService } from '../../core/database/prisma.service';
import type { CourierFetch } from '../courier-integrations/providers/courier-http';
import { FraudCheckService } from './fraud-check.service';
import { normalizeBdPhone, parseFraudReport } from './fraudbd.client';

const SECRET = 'test-secret-that-is-long-enough-123456';

const SAMPLE = {
  status: true,
  message: 'Success',
  data: {
    Summaries: {
      Pathao: {
        logo: 'https://fraudbd.com/pathao.png',
        data_type: 'rating',
        customer_rating: 'good_customer',
        risk_level: 'low',
        message: 'Good customer',
        total: 0,
        success: 0,
        cancel: 0,
      },
      Steadfast: { data_type: 'delivery', total: 10, success: 9, cancel: 1 },
      Redx: { data_type: 'delivery', total: 2, success: 1, cancel: 1 },
    },
    totalSummary: { total: 12, success: 10, cancel: 2 },
  },
};

type Store = {
  settings: FraudCheckSettings | null;
  results: Map<string, FraudCheckResult>;
};

function fakePrisma(store: Store) {
  const settings = {
    findUnique: jest.fn(() => Promise.resolve(store.settings)),
    upsert: jest.fn(
      (args: {
        create: Partial<FraudCheckSettings>;
        update: Partial<FraudCheckSettings>;
      }) => {
        store.settings = store.settings
          ? { ...store.settings, ...args.update }
          : {
              id: 'fraudbd',
              isActive: false,
              sandbox: false,
              apiKey: null,
              cacheHours: 24,
              lastTestedAt: null,
              lastTestOk: null,
              lastTestMessage: null,
              updatedById: null,
              createdAt: new Date(),
              updatedAt: new Date(),
              ...args.create,
            };
        return Promise.resolve(store.settings);
      },
    ),
  };
  const results = {
    findUnique: jest.fn((args: { where: { phone: string } }) =>
      Promise.resolve(store.results.get(args.where.phone) ?? null),
    ),
    findMany: jest.fn((args: { where: { phone: { in: string[] } } }) =>
      Promise.resolve(
        args.where.phone.in
          .map((phone) => store.results.get(phone))
          .filter(Boolean),
      ),
    ),
    upsert: jest.fn(
      (args: { where: { phone: string }; create: FraudCheckResult }) => {
        const row = { ...args.create, phone: args.where.phone };
        store.results.set(row.phone, row);
        return Promise.resolve(row);
      },
    ),
  };
  const order = {
    findMany: jest.fn((args: { where: { id: { in: string[] } } }) =>
      Promise.resolve(
        [
          {
            id: 'o1',
            orderNo: 'ORD-1',
            shipPhone: '+880 1712-345678',
            address: null,
            customer: null,
          },
          {
            id: 'o2',
            orderNo: 'ORD-2',
            shipPhone: 'n/a',
            address: { phone: '01812345678' },
            customer: null,
          },
          {
            id: 'o3',
            orderNo: 'ORD-3',
            shipPhone: null,
            address: null,
            customer: null,
          },
        ].filter((row) => args.where.id.in.includes(row.id)),
      ),
    ),
  };
  return {
    prisma: {
      fraudCheckSettings: settings,
      fraudCheckResult: results,
      order,
    } as unknown as PrismaService,
    settings,
    results,
  };
}

function setup(env: Record<string, string> = {}) {
  const store: Store = { settings: null, results: new Map() };
  const mocks = fakePrisma(store);
  const config = new ConfigService({ ACCESS_TOKEN_SECRET: SECRET, ...env });
  const service = new FraudCheckService(mocks.prisma, config);
  const calls: {
    url: string;
    headers: Record<string, string>;
    body?: string;
  }[] = [];
  let reply: { status: number; body: unknown } = { status: 200, body: SAMPLE };
  const fetcher: CourierFetch = (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body });
    return Promise.resolve({
      status: reply.status,
      text: () => Promise.resolve(JSON.stringify(reply.body)),
    });
  };
  service.fetcher = fetcher;
  return {
    service,
    store,
    calls,
    reply: (status: number, body: unknown) => {
      reply = { status, body };
    },
  };
}

describe('normalizeBdPhone', () => {
  it.each([
    ['01712345678', '01712345678'],
    ['+880 1712-345678', '01712345678'],
    ['8801712345678', '01712345678'],
    ['1712345678', '01712345678'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeBdPhone(input)).toBe(expected);
  });

  it.each(['0171234567', '01212345678', '', 'abc', null, '+44 7700 900123'])(
    'rejects %p',
    (input) => {
      expect(normalizeBdPhone(input)).toBeNull();
    },
  );
});

describe('parseFraudReport', () => {
  it('sums delivery couriers only and keeps the Pathao rating', () => {
    const report = parseFraudReport('01712345678', SAMPLE.data);
    expect(report).toMatchObject({
      total: 12,
      success: 10,
      cancel: 2,
      successRate: 83.3,
      riskLevel: 'low',
    });
    const pathao = report.couriers.find((c) => c.key === 'pathao');
    expect(pathao).toMatchObject({
      type: 'rating',
      rating: 'good_customer',
      total: 0,
      successRate: null,
    });
  });

  it('grades by delivery rate', () => {
    const at = (success: number, cancel: number) =>
      parseFraudReport('01712345678', {
        Summaries: {
          Steadfast: {
            data_type: 'delivery',
            total: success + cancel,
            success,
            cancel,
          },
        },
      }).riskLevel;
    expect(at(0, 0)).toBe('new');
    expect(at(8, 2)).toBe('low');
    expect(at(6, 4)).toBe('medium');
    expect(at(2, 8)).toBe('high');
  });

  it('marks a risky Pathao rating as high even with good counts', () => {
    const report = parseFraudReport('01712345678', {
      Summaries: {
        Pathao: { data_type: 'rating', risk_level: 'very_high' },
        Steadfast: { data_type: 'delivery', total: 10, success: 10, cancel: 0 },
      },
    });
    expect(report.riskLevel).toBe('high');
  });

  it('survives a missing or odd payload', () => {
    expect(parseFraudReport('01712345678', null)).toMatchObject({
      total: 0,
      riskLevel: 'new',
      couriers: [],
    });
  });
});

describe('FraudCheckService', () => {
  it('refuses to check when no key is set', async () => {
    const { service } = setup();
    await expect(service.check('01712345678', 'u1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('rejects an invalid phone before calling FraudBD', async () => {
    const { service, calls } = setup({ FRAUDBD_API_KEY: 'env-key' });
    await expect(service.check('12345', 'u1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(calls).toHaveLength(0);
  });

  it('uses the env key, sends the documented request and caches the result', async () => {
    const { service, calls } = setup({ FRAUDBD_API_KEY: 'env-key' });
    const first = await service.check('+8801712345678', 'u1');
    expect(first).toMatchObject({
      phone: '01712345678',
      riskLevel: 'low',
      cached: false,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://fraudbd.com/api/check-courier-info');
    expect(calls[0].headers.api_key).toBe('env-key');
    expect(JSON.parse(calls[0].body!)).toEqual({ phone_number: '01712345678' });

    const second = await service.check('01712345678', 'u1');
    expect(second.cached).toBe(true);
    // Refresh inside a minute still reuses the saved result.
    const third = await service.check('01712345678', 'u1', true);
    expect(third.cached).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('refresh calls FraudBD again once the minimum interval passed', async () => {
    const { service, store, calls } = setup({ FRAUDBD_API_KEY: 'env-key' });
    await service.check('01712345678', 'u1');
    store.results.get('01712345678')!.checkedAt = new Date(
      Date.now() - 120_000,
    );
    const again = await service.check('01712345678', 'u1', true);
    expect(again.cached).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('stores the key encrypted, never returns it, and uses the sandbox URL', async () => {
    const { service, store, calls } = setup();
    const view = await service.updateSettings(
      { apiKey: 'my-secret-key-9876', sandbox: true, isActive: true },
      'admin',
    );
    expect(view).toMatchObject({
      enabled: true,
      hasApiKey: true,
      keySource: 'database',
      keyHint: '••••9876',
    });
    expect(JSON.stringify(view)).not.toContain('my-secret-key');
    expect(store.settings!.apiKey).not.toContain('my-secret-key');

    await service.check('01712345678', 'u1');
    expect(calls[0].url).toBe(
      'https://fraudbd.com/api/sandbox/check-courier-info',
    );
    expect(calls[0].headers.api_key).toBe('my-secret-key-9876');
  });

  it('turning the check off stops new lookups but keeps saved results visible', async () => {
    const { service, calls } = setup({ FRAUDBD_API_KEY: 'env-key' });
    await service.check('01712345678', 'u1');
    await service.updateSettings({ isActive: false }, 'admin');
    expect((await service.check('01712345678', 'u1')).cached).toBe(true);
    await expect(service.check('01812345678', 'u1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(calls).toHaveLength(1);
  });

  it('turns FraudBD errors into clear messages without forwarding 401', async () => {
    const { service, reply } = setup({ FRAUDBD_API_KEY: 'bad' });
    reply(401, { status: false, message: 'Invalid API key', data: null });
    const error = await service
      .check('01712345678', 'u1')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error as Error).message).toMatch(/API key/);

    reply(200, {
      status: false,
      message: 'Usage limit (daily) reached',
      data: null,
    });
    const limited = await service
      .check('01812345678', 'u1')
      .catch((e: unknown) => e);
    expect((limited as Error).message).toMatch(/daily check limit/);

    reply(429, { status: false, message: 'Too Many Requests', data: null });
    const busy = await service
      .check('01912345678', 'u1')
      .catch((e: unknown) => e);
    expect(busy).toBeInstanceOf(HttpException);
    expect((busy as HttpException).getStatus()).toBe(429);
  });

  it('records a failed connection test instead of throwing', async () => {
    const { service, reply } = setup();
    await service.updateSettings({ apiKey: 'k-1234', sandbox: true }, 'admin');
    reply(401, { status: false, message: 'Unauthorized', data: null });
    const result = await service.testConnection('admin');
    expect(result.ok).toBe(false);
    expect(result.settings.lastTestOk).toBe(false);
  });

  it('checks an order by its shipping phone, falling back to the address', async () => {
    const { service, calls } = setup({ FRAUDBD_API_KEY: 'env-key' });
    const result = await service.checkOrder('o2', 'u1');
    expect(result).toMatchObject({ orderNo: 'ORD-2', phone: '01812345678' });
    expect(JSON.parse(calls[0].body!)).toEqual({ phone_number: '01812345678' });
    await expect(service.checkOrder('o3', 'u1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('lookup returns saved badges only and never calls FraudBD', async () => {
    const { service, calls } = setup({ FRAUDBD_API_KEY: 'env-key' });
    await service.checkOrder('o1', 'u1');
    const lookup = await service.lookupOrders(['o1', 'o2', 'o3']);
    expect(lookup.enabled).toBe(true);
    expect(lookup.results.o1).toMatchObject({
      phone: '01712345678',
      riskLevel: 'low',
    });
    expect(lookup.results.o2).toBeNull();
    expect(lookup.results.o3).toBeNull();
    expect(calls).toHaveLength(1);
  });
});
