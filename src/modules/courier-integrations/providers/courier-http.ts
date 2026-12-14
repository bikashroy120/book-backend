/** Error raised for any failed call to a courier API. */
export class CourierApiError extends Error {
  constructor(
    message: string,
    /** HTTP status from the courier, or 0 for network/timeout failures. */
    readonly status: number,
    /** Field errors returned by the courier, when it sends them. */
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'CourierApiError';
  }
}

export type CourierFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ status: number; text(): Promise<string> }>;

const DEFAULT_TIMEOUT_MS = 20_000;

/** Global fetch with a timeout. Injected so tests can replace it. */
export const defaultCourierFetch: CourierFetch = async (url, init) => {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });
  return response;
};

function firstErrorMessage(errors: unknown): string | undefined {
  if (!errors || typeof errors !== 'object') return undefined;
  for (const value of Object.values(errors as Record<string, unknown>)) {
    if (typeof value === 'string' && value.trim()) return value;
    if (Array.isArray(value)) {
      const text = value.find(
        (item): item is string => typeof item === 'string' && !!item.trim(),
      );
      if (text) return text;
    }
  }
  return undefined;
}

/**
 * Sends a JSON request and returns the parsed body. Non-2xx responses (and
 * network failures) become CourierApiError with the courier's own message
 * where one is available.
 */
export async function requestJson(
  fetcher: CourierFetch,
  label: string,
  url: string,
  init: {
    method: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: unknown;
  },
): Promise<Record<string, unknown>> {
  let response: Awaited<ReturnType<CourierFetch>>;
  try {
    response = await fetcher(url, {
      method: init.method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...init.headers,
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError');
    throw new CourierApiError(
      timedOut
        ? `${label} did not respond in time. Check the courier panel before trying again.`
        : `Could not reach ${label}. Check the internet connection and try again.`,
      0,
    );
  }

  const text = await response.text();
  let body: Record<string, unknown> = {};
  if (text) {
    try {
      const parsed: unknown = JSON.parse(text);
      body =
        parsed && typeof parsed === 'object'
          ? (parsed as Record<string, unknown>)
          : { value: parsed };
    } catch {
      body = { message: text.slice(0, 300) };
    }
  }

  if (response.status < 200 || response.status >= 300) {
    const errors = body.errors;
    const message =
      firstErrorMessage(errors) ||
      (typeof body.message === 'string' && body.message) ||
      (typeof body.error === 'string' && body.error) ||
      (response.status === 401
        ? `${label} rejected the credentials`
        : `${label} request failed (HTTP ${response.status})`);
    throw new CourierApiError(message, response.status, errors);
  }
  return body;
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

export function asNumber(value: unknown): number | undefined {
  const number = typeof value === 'string' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number)
    ? number
    : undefined;
}
