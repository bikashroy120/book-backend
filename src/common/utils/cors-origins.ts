export function corsOrigins(
  frontendUrl: string,
  additionalOrigins = '',
): string[] {
  const configuredOrigins = [
    frontendUrl,
    ...additionalOrigins.split(',').map((origin) => origin.trim()),
  ].filter(Boolean);
  const origins = new Set<string>();

  for (const value of configuredOrigins) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error(`Invalid CORS origin: ${value}`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error(`Invalid CORS origin protocol: ${value}`);
    }
    origins.add(url.origin);
  }

  return [...origins];
}
