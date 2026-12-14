import { formatAddress } from './mail.config';
import type { MailTransport, OutgoingMail } from './mail.types';

export type MailFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ status: number; text(): Promise<string> }>;

export const defaultMailFetch: MailFetch = (url, init) =>
  fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });

export class MailProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Pulls a readable reason out of a provider's error body. */
function reasonFrom(body: string): string | undefined {
  try {
    const data = JSON.parse(body) as Record<string, unknown>;
    const errors = data.errors;
    if (Array.isArray(errors) && errors.length) {
      const first = errors[0] as Record<string, unknown>;
      if (typeof first.message === 'string') return first.message;
    }
    if (typeof data.message === 'string') return data.message;
    if (typeof data.error === 'string') return data.error;
  } catch {
    // not JSON
  }
  return body ? body.slice(0, 200) : undefined;
}

async function post(
  fetcher: MailFetch,
  label: string,
  url: string,
  headers: Record<string, string>,
  body: unknown,
) {
  const response = await fetcher(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...headers,
    },
    body: JSON.stringify(body),
  });
  if (response.status < 200 || response.status >= 300) {
    const reason = reasonFrom(await response.text().catch(() => ''));
    const hint =
      response.status === 401 || response.status === 403
        ? 'the API key was rejected'
        : reason || `HTTP ${response.status}`;
    throw new MailProviderError(`${label}: ${hint}`, response.status);
  }
}

/** https://resend.com — POST /emails */
export class ResendMailTransport implements MailTransport {
  readonly name = 'resend' as const;
  constructor(
    private readonly apiKey: string,
    private readonly fetcher: MailFetch = defaultMailFetch,
  ) {}

  sendMail(message: OutgoingMail) {
    return post(
      this.fetcher,
      'Resend',
      'https://api.resend.com/emails',
      { Authorization: `Bearer ${this.apiKey}` },
      {
        from: formatAddress(message.from),
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
      },
    );
  }
}

/** https://brevo.com (Sendinblue) — POST /v3/smtp/email */
export class BrevoMailTransport implements MailTransport {
  readonly name = 'brevo' as const;
  constructor(
    private readonly apiKey: string,
    private readonly fetcher: MailFetch = defaultMailFetch,
  ) {}

  sendMail(message: OutgoingMail) {
    return post(
      this.fetcher,
      'Brevo',
      'https://api.brevo.com/v3/smtp/email',
      { 'api-key': this.apiKey },
      {
        sender: message.from,
        to: [{ email: message.to }],
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
        ...(message.replyTo ? { replyTo: { email: message.replyTo } } : {}),
      },
    );
  }
}

/** https://sendgrid.com — POST /v3/mail/send */
export class SendGridMailTransport implements MailTransport {
  readonly name = 'sendgrid' as const;
  constructor(
    private readonly apiKey: string,
    private readonly fetcher: MailFetch = defaultMailFetch,
  ) {}

  sendMail(message: OutgoingMail) {
    return post(
      this.fetcher,
      'SendGrid',
      'https://api.sendgrid.com/v3/mail/send',
      { Authorization: `Bearer ${this.apiKey}` },
      {
        personalizations: [{ to: [{ email: message.to }] }],
        from: message.from,
        ...(message.replyTo ? { reply_to: { email: message.replyTo } } : {}),
        subject: message.subject,
        // SendGrid requires text/plain before text/html.
        content: [
          { type: 'text/plain', value: message.text },
          { type: 'text/html', value: message.html },
        ],
      },
    );
  }
}
