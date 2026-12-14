import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ADMIN_ROLES } from '../../common/constants/roles';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import { SendTestMailDTO } from './dto/send-test-mail.dto';
import { mailTemplates } from './mail.templates';
import { MailService } from './mail.service';

/** Email setup check for admins. Settings themselves live in env vars. */
@Controller('admin/mail')
@Roles(...ADMIN_ROLES)
export class MailController {
  constructor(private readonly mail: MailService) {}

  @Get()
  status() {
    return this.mail.status();
  }

  @Post('test')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async sendTest(
    @CurrentUser() user: AuthUser,
    @Body() input: SendTestMailDTO,
  ) {
    const to = input.to ?? user.email;
    const status = this.mail.status();
    const result = await this.mail.send(
      to,
      mailTemplates.test(status.providerLabel),
    );
    return {
      ...result,
      to,
      message: result.delivered
        ? `Test email sent to ${to} via ${status.providerLabel}. Check the inbox (and spam folder).`
        : status.configured
          ? `Sending failed: ${result.error}`
          : 'No email provider is configured yet, so nothing was sent.',
    };
  }
}
