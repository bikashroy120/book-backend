export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  /** Plain-text version; generated from the HTML when left out. */
  text?: string;
  replyTo?: string;
}

/** A message ready for a transport: sender resolved, text always present. */
export interface OutgoingMail extends MailMessage {
  from: MailAddress;
  text: string;
}

export interface MailAddress {
  name?: string;
  email: string;
}

export interface MailTransport {
  readonly name: MailProvider;
  sendMail(message: OutgoingMail): Promise<void>;
}

export interface MailResult {
  delivered: boolean;
  provider: MailProvider;
  /** Why the mail was not delivered (never contains secrets). */
  error?: string;
}

export const MAIL_PROVIDERS = [
  'console',
  'smtp',
  'resend',
  'brevo',
  'sendgrid',
] as const;
export type MailProvider = (typeof MAIL_PROVIDERS)[number];

export const MAIL_TRANSPORT = Symbol('MAIL_TRANSPORT');
