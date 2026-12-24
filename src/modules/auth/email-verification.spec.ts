import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { TokenType, UserRole } from '@prisma/client';
import { sha256 } from '../../common/utils/crypto';
import { PrismaService } from '../../core/database/prisma.service';
import { MailService } from '../../core/mail/mail.service';
import type { MailTemplate } from '../../core/mail/mail.templates';
import { AuthService } from './auth.service';

const baseEnv: Record<string, string> = {
  FRONTEND_URL: 'https://shop.example.com',
  NODE_ENV: 'production',
  ACCESS_TOKEN_SECRET: 'a'.repeat(32),
  REFRESH_TOKEN_SECRET: 'b'.repeat(32),
  ACCESS_TOKEN_EXPIRES: '15m',
  REFRESH_TOKEN_EXPIRES: '7d',
};

/** `verificationRoles` mirrors the EMAIL_VERIFICATION_ROLES env var. */
function setup(verificationRoles?: string) {
  const env: Record<string, string> = {
    ...baseEnv,
    ...(verificationRoles
      ? { EMAIL_VERIFICATION_ROLES: verificationRoles }
      : {}),
  };
  const config = {
    get: (key: string) => env[key],
    getOrThrow: (key: string) => env[key],
  } as unknown as ConfigService;
  const tokens = {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn().mockResolvedValue({}),
    deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const users = {
    findUnique: jest.fn(),
    create: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const prisma = {
    user: users,
    verificationToken: tokens,
    $transaction: jest.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: unknown) => unknown)({
            user: users,
            verificationToken: tokens,
          })
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const send = jest.fn((to: string, template: MailTemplate) => {
    void to;
    void template;
    return Promise.resolve({ delivered: true, provider: 'smtp' });
  });
  const mail = {
    send,
    link: (path: string, params: Record<string, string>) =>
      `https://shop.example.com${path}?token=${params.token}`,
  } as unknown as MailService;
  const service = new AuthService(
    prisma as unknown as PrismaService,
    {
      signAsync: jest.fn().mockResolvedValue('token'),
    } as unknown as JwtService,
    config,
    mail,
  );
  return { service, tokens, users, send };
}

const tokenFrom = (url: string | undefined) =>
  new URL(url ?? '').searchParams.get('token') ?? '';

describe('email verification', () => {
  it('asks nobody to verify by default', async () => {
    const { service, users, tokens, send } = setup();
    users.create.mockResolvedValue({
      id: 'u1',
      name: 'Rahim',
      email: 'rahim@example.com',
      role: UserRole.USER,
      avatarUrl: null,
      language: 'bn',
      emailVerifiedAt: null,
      phone: null,
    });

    const { user } = await service.register({
      name: 'Rahim',
      email: 'rahim@example.com',
      password: 'Secret123!',
    });

    expect(user).toMatchObject({
      emailVerified: false,
      emailVerificationRequired: false,
    });
    expect(send).not.toHaveBeenCalled();
    expect(tokens.create).not.toHaveBeenCalled();
  });

  it('sends a link whose token is stored only as a hash when switched on', async () => {
    const { service, tokens, users, send } = setup('AUTHOR');
    users.findUnique.mockResolvedValue({
      id: 'u1',
      name: 'Rahim',
      email: 'rahim@example.com',
      role: UserRole.AUTHOR,
      emailVerifiedAt: null,
    });
    tokens.findFirst.mockResolvedValue(null);

    await service.resendVerification('u1');

    const raw = tokenFrom(send.mock.calls[0][1].button?.url);
    expect(raw).not.toBe('');
    const stored = (
      tokens.create.mock.calls[0] as [{ data: { token: string } }]
    )[0].data.token;
    expect(stored).toBe(sha256(raw));
    expect(stored).not.toBe(raw);
  });

  it('sends no verification links to roles that are not listed', async () => {
    const { service, users, send } = setup('USER');
    users.findUnique.mockResolvedValue({
      id: 'u1',
      name: 'Rahim',
      email: 'rahim@example.com',
      role: UserRole.AUTHOR,
      emailVerifiedAt: null,
    });
    await expect(service.resendVerification('u1')).resolves.toMatchObject({
      data: { required: false, sent: false },
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('records the verification and retires every link', async () => {
    const { service, tokens, users } = setup();
    tokens.findUnique.mockResolvedValue({
      id: 't1',
      type: TokenType.VERIFY_EMAIL,
      expiresAt: new Date(Date.now() + 60_000),
      userId: 'u1',
    });

    await expect(service.verifyEmail({ token: 'raw' })).resolves.toMatchObject({
      data: { emailVerified: true },
    });
    expect(tokens.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { token: sha256('raw') } }),
    );
    expect(users.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', emailVerifiedAt: null },
      data: { emailVerifiedAt: expect.any(Date) as unknown },
    });
    expect(tokens.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1', type: TokenType.VERIFY_EMAIL },
    });
  });

  it('rejects expired, unknown and wrong-type tokens', async () => {
    const { service, tokens, users } = setup();
    for (const token of [
      null,
      {
        id: 't',
        type: TokenType.VERIFY_EMAIL,
        expiresAt: new Date(Date.now() - 1),
        userId: 'u1',
      },
      {
        id: 't',
        type: TokenType.RESET_PASSWORD,
        expiresAt: new Date(Date.now() + 60_000),
        userId: 'u1',
      },
    ]) {
      tokens.findUnique.mockResolvedValueOnce(token);
      await expect(service.verifyEmail({ token: 'x' })).rejects.toThrow(
        'invalid or has expired',
      );
    }
    expect(users.updateMany).not.toHaveBeenCalled();
  });

  it('resends a fresh link, replacing older ones', async () => {
    const { service, tokens, users, send } = setup('AUTHOR');
    users.findUnique.mockResolvedValue({
      id: 'u1',
      name: 'Rahim',
      email: 'rahim@example.com',
      role: UserRole.AUTHOR,
      emailVerifiedAt: null,
    });
    tokens.findFirst.mockResolvedValue({
      createdAt: new Date(Date.now() - 5 * 60_000),
    });

    await expect(service.resendVerification('u1')).resolves.toMatchObject({
      data: { alreadyVerified: false, sent: true },
    });
    expect(tokens.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1', type: TokenType.VERIFY_EMAIL },
    });
    expect(tokens.create).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('rahim@example.com', expect.anything());
  });

  it('does not resend within a minute or to verified users', async () => {
    const { service, tokens, users, send } = setup('AUTHOR');
    users.findUnique.mockResolvedValueOnce({
      id: 'u1',
      name: 'R',
      email: 'r@example.com',
      role: UserRole.AUTHOR,
      emailVerifiedAt: null,
    });
    tokens.findFirst.mockResolvedValueOnce({ createdAt: new Date() });
    await expect(service.resendVerification('u1')).rejects.toThrow(
      'wait a minute',
    );

    users.findUnique.mockResolvedValueOnce({
      id: 'u1',
      name: 'R',
      email: 'r@example.com',
      role: UserRole.AUTHOR,
      emailVerifiedAt: new Date(),
    });
    await expect(service.resendVerification('u1')).resolves.toMatchObject({
      data: { alreadyVerified: true },
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('sends customers a link on sign-up only when USER is listed', async () => {
    const { service, users, tokens, send } = setup('user, author');
    users.create.mockResolvedValue({
      id: 'u2',
      name: 'Karim',
      email: 'karim@example.com',
      role: UserRole.USER,
      avatarUrl: null,
      language: 'bn',
      emailVerifiedAt: null,
      phone: null,
    });
    const { user } = await service.register({
      name: 'Karim',
      email: 'karim@example.com',
      password: 'Secret123!',
    });
    expect(user.emailVerificationRequired).toBe(true);
    expect(tokens.create).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('karim@example.com', expect.anything());
  });
});
