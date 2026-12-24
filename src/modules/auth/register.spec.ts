import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PrismaService } from '../../core/database/prisma.service';
import { MailService } from '../../core/mail/mail.service';
import { AuthService } from './auth.service';
import { RegisterDTO } from './dto/register.dto';

const env: Record<string, string> = {
  FRONTEND_URL: 'https://shop.example.com',
  NODE_ENV: 'production',
  ACCESS_TOKEN_SECRET: 'a'.repeat(32),
  REFRESH_TOKEN_SECRET: 'b'.repeat(32),
  ACCESS_TOKEN_EXPIRES: '15m',
  REFRESH_TOKEN_EXPIRES: '7d',
};

function setup() {
  const config = {
    get: (key: string) => env[key],
    getOrThrow: (key: string) => env[key],
  } as unknown as ConfigService;
  const users = {
    create: jest.fn((args: { data: Record<string, unknown> }) =>
      Promise.resolve({
        id: 'u1',
        name: args.data.name,
        email: args.data.email ?? null,
        phone: args.data.phone ?? null,
        role: UserRole.USER,
        avatarUrl: null,
        language: 'bn',
        emailVerifiedAt: null,
      }),
    ),
  };
  const jwt = {
    signAsync: jest.fn((payload: unknown, options: { secret: string }) =>
      Promise.resolve(
        options.secret === env.ACCESS_TOKEN_SECRET ? 'access' : 'refresh',
      ),
    ),
  };
  const send = jest.fn();
  const service = new AuthService(
    { user: users } as unknown as PrismaService,
    jwt as unknown as JwtService,
    config,
    { send, link: jest.fn() } as unknown as MailService,
  );
  return { service, users, jwt, send };
}

async function errorsFor(body: Record<string, unknown>) {
  const dto = plainToInstance(RegisterDTO, body);
  const errors = await validate(dto);
  return errors.map((error) => error.property);
}

describe('RegisterDTO', () => {
  it('accepts an email without a phone', async () => {
    expect(
      await errorsFor({
        name: 'Rahim',
        email: 'rahim@example.com',
        password: 'Secret123',
      }),
    ).toEqual([]);
  });

  it('accepts a phone without an email', async () => {
    expect(
      await errorsFor({
        name: 'Rahim',
        phone: '01712345678',
        password: 'Secret123',
      }),
    ).toEqual([]);
  });

  it('treats an empty email as missing', async () => {
    expect(
      await errorsFor({
        name: 'Rahim',
        email: '  ',
        phone: '01712345678',
        password: 'Secret123',
      }),
    ).toEqual([]);
  });

  it('rejects a sign-up with neither email nor phone', async () => {
    const properties = await errorsFor({
      name: 'Rahim',
      password: 'Secret123',
    });
    expect(properties).toContain('email');
  });
});

describe('AuthService.register', () => {
  it('signs a phone-only reader in straight away', async () => {
    const { service, users, jwt, send } = setup();

    const result = await service.register({
      name: 'Rahim',
      phone: '01712345678',
      password: 'Secret123',
    });

    const created = users.create.mock.calls[0][0].data;
    expect(created).toMatchObject({ phone: '01712345678' });
    expect(created).not.toHaveProperty('email');
    expect(created.lastLoginAt).toBeInstanceOf(Date);
    expect(result).toMatchObject({
      accessToken: 'access',
      refreshToken: 'refresh',
      user: {
        id: 'u1',
        email: null,
        phone: '01712345678',
        emailVerificationRequired: false,
      },
    });
    expect(jwt.signAsync).toHaveBeenCalledWith(
      { sub: 'u1', email: null, role: UserRole.USER },
      expect.anything(),
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('signs an email-only reader in straight away', async () => {
    const { service } = setup();

    const result = await service.register({
      name: 'Karim',
      email: 'karim@example.com',
      password: 'Secret123',
    });

    expect(result.accessToken).toBe('access');
    expect(result.refreshToken).toBe('refresh');
    expect(result.user).toMatchObject({
      email: 'karim@example.com',
      phone: null,
    });
    expect(result.user).not.toHaveProperty('password');
  });
});

describe('AuthService.refresh', () => {
  it('refreshes a phone-only reader whose token has no email', async () => {
    const users = {
      findUnique: jest.fn().mockResolvedValue({
        id: 'u1',
        email: null,
        role: UserRole.USER,
        status: 'ACTIVE',
      }),
    };
    const jwt = {
      verifyAsync: jest
        .fn()
        .mockResolvedValue({ sub: 'u1', email: null, role: UserRole.USER }),
      signAsync: jest.fn().mockResolvedValue('access'),
    };
    const service = new AuthService(
      { user: users } as unknown as PrismaService,
      jwt as unknown as JwtService,
      {
        get: (key: string) => env[key],
        getOrThrow: (key: string) => env[key],
      } as unknown as ConfigService,
      {} as MailService,
    );

    await expect(service.refresh({ refreshToken: 'r' })).resolves.toEqual({
      accessToken: 'access',
    });
  });
});
