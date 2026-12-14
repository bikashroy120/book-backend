import type { MailAddress, MailProvider } from './mail.types';
import { MAIL_PROVIDERS } from './mail.types';

/**
 * Email settings, read from environment variables so any provider can be
 * plugged in later without code changes:
 *
 *   MAIL_PROVIDER   console | smtp | resend | brevo | sendgrid (optional:
 *                   detected from whichever credentials below are set)
 *   MAIL_FROM       "Name <address@domain>"
 *   MAIL_REPLY_TO   optional reply address
 *   SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS
 *   RESEND_API_KEY | BREVO_API_KEY | SENDGRID_API_KEY
 */
export interface MailConfig {
  provider: MailProvider;
  /** True when the provider was chosen from the credentials present. */
  detected: boolean;
  from: MailAddress | null;
  replyTo?: string;
  smtp?: {
    host: string;
    port: number;
    secure: boolean;
    user?: string;
    pass?: string;
  };
  apiKey?: string;
  /** Problems that stop mail from being delivered. */
  problems: string[];
}

type Env = (key: string) => string | undefined;

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function isEmailAddress(value: string): boolean {
  return EMAIL.test(value.trim());
}

/** Parses `Name <email>` or a bare `email`. */
export function parseAddress(value: string | undefined): MailAddress | null {
  const raw = value?.trim();
  if (!raw) return null;
  const match = /^(.*)<([^<>]+)>$/.exec(raw);
  const email = (match ? match[2] : raw).trim();
  if (!isEmailAddress(email)) return null;
  const name = match?.[1].trim().replace(/^"|"$/g, '').trim();
  return name ? { name, email } : { email };
}

export function formatAddress(address: MailAddress): string {
  return address.name
    ? `"${address.name.replace(/["\\\r\n]/g, '')}" <${address.email}>`
    : address.email;
}

function detectProvider(env: Env): MailProvider {
  if (env('SMTP_HOST')) return 'smtp';
  if (env('RESEND_API_KEY')) return 'resend';
  if (env('BREVO_API_KEY')) return 'brevo';
  if (env('SENDGRID_API_KEY')) return 'sendgrid';
  return 'console';
}

const API_KEY_ENV: Partial<Record<MailProvider, string>> = {
  resend: 'RESEND_API_KEY',
  brevo: 'BREVO_API_KEY',
  sendgrid: 'SENDGRID_API_KEY',
};

export function resolveMailConfig(read: Env): MailConfig {
  const env: Env = (key) => read(key)?.trim() || undefined;
  const problems: string[] = [];

  const requested = env('MAIL_PROVIDER')?.toLowerCase();
  let provider: MailProvider;
  let detected = false;
  if (requested && (MAIL_PROVIDERS as readonly string[]).includes(requested)) {
    provider = requested as MailProvider;
  } else {
    if (requested) {
      problems.push(
        `MAIL_PROVIDER "${requested}" is not supported (use ${MAIL_PROVIDERS.join(', ')})`,
      );
    }
    provider = detectProvider(env);
    detected = true;
  }

  const from = parseAddress(env('MAIL_FROM'));
  if (!from) {
    problems.push('MAIL_FROM must look like "Shop Name <no-reply@domain.com>"');
  }
  const replyTo = env('MAIL_REPLY_TO');
  if (replyTo && !isEmailAddress(replyTo)) {
    problems.push('MAIL_REPLY_TO is not a valid email address');
  }

  const config: MailConfig = {
    provider,
    detected,
    from,
    ...(replyTo && isEmailAddress(replyTo) ? { replyTo } : {}),
    problems,
  };

  if (provider === 'smtp') {
    const host = env('SMTP_HOST');
    const port = Number(env('SMTP_PORT') ?? 587);
    const secureEnv = env('SMTP_SECURE')?.toLowerCase();
    if (!host) problems.push('SMTP_HOST is missing');
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      problems.push('SMTP_PORT must be a port number (usually 587 or 465)');
    }
    const user = env('SMTP_USER');
    const pass = read('SMTP_PASS') || undefined; // passwords keep spaces
    if (user && !pass) problems.push('SMTP_PASS is missing');
    config.smtp = {
      host: host ?? '',
      port,
      // Port 465 uses TLS from the start; 587/25 upgrade with STARTTLS.
      secure: secureEnv ? secureEnv === 'true' : port === 465,
      ...(user ? { user } : {}),
      ...(pass ? { pass } : {}),
    };
  }

  const keyEnv = API_KEY_ENV[provider];
  if (keyEnv) {
    config.apiKey = env(keyEnv);
    if (!config.apiKey) problems.push(`${keyEnv} is missing`);
  }

  return config;
}
