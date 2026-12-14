import { Logger } from '@nestjs/common';
import type { MailTransport, OutgoingMail } from './mail.types';

/**
 * Used until an email provider is configured: nothing is sent. Outside
 * production the text body is logged so links can be opened while testing.
 */
export class ConsoleMailTransport implements MailTransport {
  readonly name = 'console' as const;
  private readonly logger = new Logger('Mail');

  constructor(private readonly logBodies = false) {}

  sendMail(message: OutgoingMail): Promise<void> {
    this.logger.log(
      `Not sent (no email provider configured) → ${message.to}: ${message.subject}`,
    );
    if (this.logBodies) this.logger.debug(message.text);
    return Promise.resolve();
  }
}
