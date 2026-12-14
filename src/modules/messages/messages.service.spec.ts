import { BadRequestException } from '@nestjs/common';
import { MessageStatus, Prisma, UserRole } from '@prisma/client';
import type { AuthUser } from '../../common/types/auth-user';
import { ConfigService } from '@nestjs/config';
import { MailService } from '../../core/mail/mail.service';
import type { MailTransport, OutgoingMail } from '../../core/mail/mail.types';

function mailServiceWith(transport: MailTransport) {
  const env: Record<string, string> = {
    MAIL_FROM: 'Shop <shop@example.test>',
    FRONTEND_URL: 'https://shop.example.test',
  };
  const config = {
    get: (key: string) => env[key],
  } as unknown as ConfigService;
  return new MailService(config, transport);
}
import { PrismaService } from '../../core/database/prisma.service';
import { MessagesService } from './messages.service';

describe('MessagesService', () => {
  it('rejects a contact submission when the honeypot is filled', async () => {
    const create = jest.fn();
    const prisma = {
      contactMessage: { create },
    } as unknown as PrismaService;
    const service = new MessagesService(prisma, {} as MailService);

    await expect(
      service.createContact({
        name: 'Reader',
        email: 'reader@example.test',
        subject: 'Question',
        message: 'Hello',
        website: 'https://bot.example.test',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });

  it('stores valid public contact submissions without the honeypot field', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'message-1' });
    const prisma = {
      contactMessage: { create },
    } as unknown as PrismaService;
    const service = new MessagesService(prisma, {} as MailService);

    await service.createContact({
      name: ' Reader ',
      email: 'reader@example.test',
      subject: ' Question ',
      message: ' Hello ',
      website: '',
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          name: 'Reader',
          email: 'reader@example.test',
          subject: 'Question',
          message: 'Hello',
        },
      }),
    );
  });

  it('emails escaped replies and marks messages as replied', async () => {
    const findUnique = jest
      .fn()
      .mockResolvedValueOnce({
        id: 'message-1',
        email: 'reader@example.test',
        subject: 'A <question>',
      })
      .mockResolvedValueOnce({
        id: 'message-1',
        status: MessageStatus.REPLIED,
      });
    let updateData: Prisma.ContactMessageUpdateInput | undefined;
    const update = jest
      .fn()
      .mockImplementation(
        (args: { data: Prisma.ContactMessageUpdateInput }) => {
          updateData = args.data;
          return Promise.resolve({ id: 'message-1' });
        },
      );
    const prisma = {
      contactMessage: { findUnique, update },
    } as unknown as PrismaService;
    const sendMail = jest.fn((message: OutgoingMail) => {
      void message;
      return Promise.resolve();
    });
    const mail = mailServiceWith({ name: 'smtp', sendMail });
    const service = new MessagesService(prisma, mail);
    const user: AuthUser = {
      id: 'staff-1',
      email: 'staff@example.test',
      role: UserRole.ADMIN,
    };

    await service.reply('message-1', user, { reply: '<script>no</script>' });

    const sent = sendMail.mock.calls[0][0];
    expect(sent.to).toBe('reader@example.test');
    expect(sent.subject).toBe('Re: A <question>');
    expect(sent.html).toContain('&lt;script&gt;no&lt;/script&gt;');
    expect(sent.html).not.toContain('<script>');
    expect(sent.text).toContain('<script>no</script>');
    expect(updateData).toMatchObject({
      reply: '<script>no</script>',
      status: MessageStatus.REPLIED,
      repliedById: 'staff-1',
    });
    expect(updateData?.repliedAt).toBeInstanceOf(Date);
  });

  it('does not mark a message replied when the email fails', async () => {
    const findUnique = jest.fn().mockResolvedValueOnce({
      id: 'message-1',
      name: 'Reader',
      email: 'reader@example.test',
      subject: 'Hi',
    });
    const update = jest.fn();
    const prisma = {
      contactMessage: { findUnique, update },
    } as unknown as PrismaService;
    const mail = mailServiceWith({
      name: 'smtp',
      sendMail: () => Promise.reject(new Error('SMTP login failed')),
    });
    const service = new MessagesService(prisma, mail);

    await expect(
      service.reply(
        'message-1',
        { id: 'staff-1', email: 'staff@example.test', role: UserRole.ADMIN },
        { reply: 'Thanks' },
      ),
    ).rejects.toThrow('SMTP login failed');
    expect(update).not.toHaveBeenCalled();
  });
});
