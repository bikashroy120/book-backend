import { CourierProvider, DeliveryStatus } from '@prisma/client';
import { SecretBox } from '../../../common/utils/secret-box';
import { CourierApiError, CourierFetch } from './courier-http';
import { PathaoClient } from './pathao.client';
import { deliveryPath, mapCourierStatus } from './status-map';
import { SteadfastClient } from './steadfast.client';

function fakeFetch(
  responses: { status: number; body: unknown }[],
): jest.MockedFunction<CourierFetch> {
  const queue = [...responses];
  return jest.fn<ReturnType<CourierFetch>, Parameters<CourierFetch>>(() => {
    const next = queue.shift();
    if (!next) throw new Error('unexpected request');
    return Promise.resolve({
      status: next.status,
      text: () => Promise.resolve(JSON.stringify(next.body)),
    });
  });
}

describe('SecretBox', () => {
  it('round-trips and rejects tampered data', () => {
    const box = new SecretBox('a-long-enough-secret-value');
    const sealed = box.encryptJson({ apiKey: 'k', secretKey: 's' });
    expect(sealed).not.toContain('secretKey');
    expect(box.decryptJson(sealed)).toEqual({ apiKey: 'k', secretKey: 's' });

    const parts = sealed.split(':');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => box.decrypt(parts.join(':'))).toThrow();
    expect(() =>
      new SecretBox('another-long-secret-value').decrypt(sealed),
    ).toThrow();
  });
});

describe('courier status mapping', () => {
  it('maps Steadfast statuses conservatively', () => {
    const map = (status: string) =>
      mapCourierStatus(CourierProvider.STEADFAST, status);
    expect(map('in_review')).toBeNull();
    expect(map('pending')).toBe(DeliveryStatus.IN_TRANSIT);
    expect(map('delivered')).toBe(DeliveryStatus.DELIVERED);
    expect(map('cancelled')).toBe(DeliveryStatus.FAILED);
    expect(map('partial_delivered')).toBeNull();
    expect(map('delivered_approval_pending')).toBeNull();
  });

  it('maps Pathao slugs', () => {
    const map = (status: string) =>
      mapCourierStatus(CourierProvider.PATHAO, status);
    expect(map('Pickup_Requested')).toBeNull();
    expect(map('Picked')).toBe(DeliveryStatus.IN_TRANSIT);
    expect(map('At the Sorting HUB')).toBe(DeliveryStatus.IN_TRANSIT);
    expect(map('Delivered')).toBe(DeliveryStatus.DELIVERED);
    expect(map('Partial_Delivery')).toBeNull();
    expect(map('Delivery_Failed')).toBe(DeliveryStatus.FAILED);
    expect(map('Pickup_Cancelled')).toBe(DeliveryStatus.FAILED);
  });

  it('walks forward-only delivery paths', () => {
    expect(
      deliveryPath(DeliveryStatus.READY_TO_SHIP, DeliveryStatus.DELIVERED),
    ).toEqual([DeliveryStatus.IN_TRANSIT, DeliveryStatus.DELIVERED]);
    expect(
      deliveryPath(DeliveryStatus.FAILED, DeliveryStatus.DELIVERED),
    ).toEqual([DeliveryStatus.IN_TRANSIT, DeliveryStatus.DELIVERED]);
    expect(
      deliveryPath(DeliveryStatus.DELIVERED, DeliveryStatus.IN_TRANSIT),
    ).toEqual([]);
  });
});

describe('SteadfastClient', () => {
  it('creates an order with the API key headers', async () => {
    const fetcher = fakeFetch([
      {
        status: 200,
        body: {
          status: 200,
          message: 'Consignment has been created successfully.',
          consignment: {
            consignment_id: 1424107,
            invoice: 'ORD-1',
            tracking_code: '15BAEB8A',
            status: 'in_review',
          },
        },
      },
    ]);
    const client = new SteadfastClient(
      { apiKey: 'key', secretKey: 'secret' },
      fetcher,
    );
    const result = await client.createOrder({
      invoice: 'ORD-1',
      recipientName: 'Rahim',
      recipientPhone: '01711111111',
      recipientAddress: 'House 1, Road 2, Dhanmondi, Dhaka',
      codAmount: 450,
    });

    expect(result).toMatchObject({
      consignmentId: '1424107',
      trackingCode: '15BAEB8A',
      status: 'in_review',
    });
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://portal.packzy.com/api/v1/create_order');
    expect(init.headers).toMatchObject({
      'Api-Key': 'key',
      'Secret-Key': 'secret',
    });
    expect(JSON.parse(init.body!)).toMatchObject({
      invoice: 'ORD-1',
      recipient_phone: '01711111111',
      cod_amount: 450,
    });
  });

  it('surfaces validation messages', async () => {
    const client = new SteadfastClient(
      { apiKey: 'key', secretKey: 'secret' },
      fakeFetch([
        {
          status: 422,
          body: {
            errors: { invoice: ['The invoice has already been taken.'] },
          },
        },
      ]),
    );
    await expect(
      client.createOrder({
        invoice: 'ORD-1',
        recipientName: 'Rahim',
        recipientPhone: '01711111111',
        recipientAddress: 'House 1, Road 2, Dhanmondi, Dhaka',
        codAmount: 0,
      }),
    ).rejects.toEqual(
      new CourierApiError('The invoice has already been taken.', 422),
    );
  });
});

describe('PathaoClient', () => {
  it('issues a token, then books with bearer auth', async () => {
    const fetcher = fakeFetch([
      { status: 200, body: { access_token: 'tok', expires_in: 432000 } },
      {
        status: 200,
        body: {
          message: 'Order Created Successfully',
          data: {
            consignment_id: 'DL121224VS8TTJ',
            merchant_order_id: 'ORD-1',
            order_status: 'Pending',
            delivery_fee: 80,
          },
        },
      },
    ]);
    const getToken = async (): Promise<string> =>
      (await client.issueToken()).accessToken;
    const client: PathaoClient = new PathaoClient(
      {
        clientId: 'id',
        clientSecret: 'cs',
        username: 'u@x.com',
        password: 'p',
      },
      true,
      getToken,
      fetcher,
    );

    const result = await client.createOrder({
      storeId: 7,
      merchantOrderId: 'ORD-1',
      recipientName: 'Rahim',
      recipientPhone: '01711111111',
      recipientAddress: 'House 1, Road 2, Dhanmondi, Dhaka',
      deliveryType: 48,
      itemType: 2,
      itemQuantity: 1,
      itemWeight: 0.5,
      amountToCollect: 450,
    });

    expect(result).toMatchObject({
      consignmentId: 'DL121224VS8TTJ',
      status: 'Pending',
      deliveryFee: 80,
    });
    expect(fetcher.mock.calls[0][0]).toBe(
      'https://courier-api-sandbox.pathao.com/aladdin/api/v1/issue-token',
    );
    const [url, init] = fetcher.mock.calls[1];
    expect(url).toBe(
      'https://courier-api-sandbox.pathao.com/aladdin/api/v1/orders',
    );
    expect(init.headers.Authorization).toBe('Bearer tok');
    expect(JSON.parse(init.body!)).not.toHaveProperty('recipient_city');
  });

  it('reads paginated store lists', async () => {
    const client = new PathaoClient(
      { clientId: 'id', clientSecret: 'cs', username: 'u', password: 'p' },
      false,
      () => Promise.resolve('tok'),
      fakeFetch([
        {
          status: 200,
          body: {
            data: {
              data: [
                { store_id: 7, store_name: 'Main', is_default_store: true },
              ],
            },
          },
        },
      ]),
    );
    await expect(client.listStores()).resolves.toEqual([
      { id: 7, name: 'Main', address: undefined, isDefault: true },
    ]);
  });
});
