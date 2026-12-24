import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConsoleMailTransport } from './console-mail.transport';
import {
  BrevoMailTransport,
  ResendMailTransport,
  SendGridMailTransport,
} from './http-mail.transports';
import { isEmailAddress, MailConfig, resolveMailConfig } from './mail.config';
import { MailTemplate, renderMail } from './mail.templates';
import { MAIL_TRANSPORT } from './mail.types';
import type {
  MailMessage,
  MailProvider,
  MailResult,
  MailTransport,
} from './mail.types';
import { SmtpMailTransport } from './smtp-mail.transport';

const PROVIDER_LABELS: Record<MailProvider, string> = {
  console: 'Not configured (log only)',
  smtp: 'SMTP',
  resend: 'Resend',
  brevo: 'Brevo',
  sendgrid: 'SendGrid',
};

/** Builds the transport for the resolved config (console when unusable). */
export function createMailTransport(
  config: MailConfig,
  logBodies: boolean,
): MailTransport {
  if (config.problems.length) return new ConsoleMailTransport(logBodies);
  switch (config.provider) {
    case 'smtp':
      return new SmtpMailTransport(config.smtp!);
    case 'resend':
      return new ResendMailTransport(config.apiKey!);
    case 'brevo':
      return new BrevoMailTransport(config.apiKey!);
    case 'sendgrid':
      return new SendGridMailTransport(config.apiKey!);
    default:
      return new ConsoleMailTransport(logBodies);
  }
}

/** Plain text from HTML, for providers and inboxes that prefer it. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|tr|li)>/gi, '\n')
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Sends the site's emails. Never throws: a broken or missing provider must
 * not break sign-up, password reset or orders. Callers that need to know
 * (e.g. replying to a message) check the returned result.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly settings: MailConfig;
  private readonly transport: MailTransport;
  private readonly siteUrl?: string;

  constructor(
    config: ConfigService,
    @Optional()
    @Inject(MAIL_TRANSPORT)
    transport?: MailTransport,
  ) {
    this.settings = resolveMailConfig((key) => config.get<string>(key));
    this.siteUrl = config.get<string>('FRONTEND_URL');
    const production = config.get<string>('NODE_ENV') === 'production';
    this.transport =
      transport ?? createMailTransport(this.settings, !production);

    if (this.settings.problems.length) {
      this.logger.warn(
        `Email is not being delivered: ${this.settings.problems.join('; ')}`,
      );
    } else if (this.transport.name === 'console') {
      this.logger.warn(
        'No email provider configured: emails are only logged. Set SMTP_* or an API key (see .env.example).',
      );
    }
  }

  /** True when emails actually leave the server. */
  get isConfigured(): boolean {
    return this.transport.name !== 'console';
  }

  /** Safe summary for the admin screen (no secrets). */
  status() {
    const { settings } = this;
    return {
      provider: this.transport.name,
      providerLabel: PROVIDER_LABELS[this.transport.name],
      configured: this.isConfigured,
      detected: settings.detected,
      requestedProvider: settings.provider,
      from: settings.from,
      replyTo: settings.replyTo ?? null,
      smtp: settings.smtp
        ? {
            host: settings.smtp.host || null,
            port: settings.smtp.port,
            secure: settings.smtp.secure,
            user: settings.smtp.user ?? null,
          }
        : null,
      problems: settings.problems,
    };
  }

  async sendMail(message: MailMessage): Promise<MailResult> {
    const provider = this.transport.name;
    const to = message.to?.trim();
    if (!to || !isEmailAddress(to) || /[\r\n,;]/.test(to)) {
      return { delivered: false, provider, error: 'Invalid recipient address' };
    }
    const from = this.settings.from ?? { email: 'no-reply@localhost' };
    try {
      await this.transport.sendMail({
        ...message,
        to,
        // Header injection guard.
        subject: message.subject.replace(/[\r\n]+/g, ' ').trim(),
        from,
        text: message.text ?? htmlToText(message.html),
        ...(message.replyTo || this.settings.replyTo
          ? { replyTo: message.replyTo ?? this.settings.replyTo }
          : {}),
      });
      return provider === 'console'
        ? { delivered: false, provider, error: 'No email provider configured' }
        : { delivered: true, provider };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`Email to ${to} failed via ${provider}: ${reason}`);
      return { delivered: false, provider, error: reason };
    }
  }

  /** Renders a template from mail.templates.ts and sends it. */
  /** `to` may be missing: a reader can sign up with only a phone number. */
  send(
    to: string | null | undefined,
    template: MailTemplate,
    replyTo?: string,
  ) {
    const { subject, html, text } = renderMail(template, this.siteUrl);
    return this.sendMail({
      to: to ?? '',
      subject,
      html,
      text,
      ...(replyTo ? { replyTo } : {}),
    });
  }

  /** Builds an absolute link to a frontend page. */
  link(path: string, params: Record<string, string> = {}): string {
    const url = new URL(path, this.siteUrl || 'http://localhost:3001');
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
    return url.toString();
  }
}
