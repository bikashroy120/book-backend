import { createTransport, type Transporter } from 'nodemailer';
import type { MailConfig } from './mail.config';
import { formatAddress } from './mail.config';
import type { MailTransport, OutgoingMail } from './mail.types';

/** Any SMTP server: Gmail, Zoho, Hostinger, cPanel mail, Amazon SES, etc. */
export class SmtpMailTransport implements MailTransport {
  readonly name = 'smtp' as const;
  private readonly transporter: Transporter;

  constructor(smtp: NonNullable<MailConfig['smtp']>) {
    this.transporter = createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      ...(smtp.user ? { auth: { user: smtp.user, pass: smtp.pass } } : {}),
      // Fail fast on serverless instead of hanging the request.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async sendMail(message: OutgoingMail): Promise<void> {
    await this.transporter.sendMail({
      from: formatAddress(message.from),
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
      ...(message.replyTo ? { replyTo: message.replyTo } : {}),
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }
}
