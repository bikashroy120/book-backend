import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, TokenType, UserRole, UserStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../core/database/prisma.service';
import { MailService } from '../../core/mail/mail.service';
import { mailTemplates } from '../../core/mail/mail.templates';
import { randomToken, sha256 } from '../../common/utils/crypto';
import { verificationRolesFrom } from '../../common/utils/email-verification';
import type { JwtPayload } from '../../common/types/auth-user';
import type { RegisterDTO } from './dto/register.dto';
import type { LoginDTO } from './dto/login.dto';
import type { RefreshDTO } from './dto/refresh.dto';
import type { VerifyEmailDTO } from './dto/verify-email.dto';
import type { ForgotPasswordDTO } from './dto/forgot-password.dto';
import type { ResetPasswordDTO } from './dto/reset-password.dto';

const invalidCredentialsMessage = 'Invalid email/phone or password';
const genericForgotPasswordMessage =
  'If an account exists for this email, password reset instructions will be sent.';
const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  avatarUrl: true,
  language: true,
  emailVerifiedAt: true,
} as const;
const VERIFY_EMAIL_TTL_MS = 24 * 60 * 60 * 1000;

/** Minimum gap between two verification emails for one account. */
const RESEND_COOLDOWN_MS = 60 * 1000;

type PublicUser = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: UserRole;
  avatarUrl: string | null;
  language: string;
  emailVerifiedAt: Date | null;
};
type PublicUserView = PublicUser & {
  emailVerified: boolean;
  emailVerificationRequired: boolean;
};
type SignedIn = {
  accessToken: string;
  refreshToken: string;
  user: PublicUserView;
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  /** Roles asked to verify their email (EMAIL_VERIFICATION_ROLES; default none). */
  private readonly verificationRoles: UserRole[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
  ) {
    this.verificationRoles = verificationRolesFrom(
      config.get<string>('EMAIL_VERIFICATION_ROLES'),
    );
  }

  private verificationRequired(role: UserRole): boolean {
    return this.verificationRoles.includes(role);
  }

  /** Creates a reader account and signs it in, as login would. */
  async register(input: RegisterDTO): Promise<SignedIn> {
    const password = await bcrypt.hash(input.password, 12);

    const user = await this.prisma.user.create({
      data: {
        name: input.name,
        ...(input.email ? { email: input.email } : {}),
        ...(input.phone ? { phone: input.phone } : {}),
        password,
        role: UserRole.USER,
        lastLoginAt: new Date(),
        ...(input.language ? { language: input.language } : {}),
      },
      select: publicUserSelect,
    });

    // Only when verification is switched on for customers.
    if (user.email && this.verificationRequired(UserRole.USER)) {
      const rawToken = await this.issueVerificationToken(this.prisma, user.id);
      // Best effort: a mail failure must not undo a successful sign-up.
      await this.sendVerificationEmail(
        { name: user.name, email: user.email },
        rawToken,
      );
    }

    const tokens = await this.createTokenPair(user);
    return { ...tokens, user: this.toPublicUser(user) };
  }

  /** Replaces any earlier verification link with a new one (24 h). */
  private async issueVerificationToken(
    client: Prisma.TransactionClient,
    userId: string,
  ): Promise<string> {
    const rawToken = randomToken();
    await client.verificationToken.deleteMany({
      where: { userId, type: TokenType.VERIFY_EMAIL },
    });
    await client.verificationToken.create({
      data: {
        token: sha256(rawToken),
        type: TokenType.VERIFY_EMAIL,
        userId,
        expiresAt: new Date(Date.now() + VERIFY_EMAIL_TTL_MS),
      },
    });
    return rawToken;
  }

  private sendVerificationEmail(
    user: { name: string; email: string | null },
    rawToken: string,
  ) {
    const verificationUrl = this.mail.link('/verify-email', {
      token: rawToken,
    });
    if (this.config.get<string>('NODE_ENV') !== 'production') {
      this.logger.log(`Email verification link: ${verificationUrl}`);
    }
    return this.mail.send(
      user.email,
      mailTemplates.verifyEmail(user.name, verificationUrl),
    );
  }

  /** Sends a fresh verification link to the signed-in user. */
  async resendVerification(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        emailVerifiedAt: true,
      },
    });
    if (!user) throw new NotFoundException('User not found');
    if (!user.email || !this.verificationRequired(user.role)) {
      return {
        data: { alreadyVerified: false, sent: false, required: false },
        message: 'This account does not need email verification',
      };
    }
    if (user.emailVerifiedAt) {
      return {
        data: { alreadyVerified: true, sent: false, required: true },
        message: 'Your email address is already verified',
      };
    }

    const latest = await this.prisma.verificationToken.findFirst({
      where: { userId, type: TokenType.VERIFY_EMAIL },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (
      latest &&
      Date.now() - latest.createdAt.getTime() < RESEND_COOLDOWN_MS
    ) {
      throw new HttpException(
        'A verification email was just sent. Please wait a minute and check your inbox (and spam folder).',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const rawToken = await this.issueVerificationToken(this.prisma, userId);
    const result = await this.sendVerificationEmail(user, rawToken);
    return {
      data: { alreadyVerified: false, sent: result.delivered, required: true },
      message: result.delivered
        ? `Verification email sent to ${user.email}`
        : 'The verification email could not be sent right now. Please try again later or contact us.',
    };
  }

  async login(input: LoginDTO) {
    const isPhone = /^01[3-9]\d{8}$/.test(input.identifier);
    const user = await this.prisma.user.findUnique({
      where: isPhone
        ? { phone: input.identifier }
        : { email: input.identifier },
      select: {
        ...publicUserSelect,
        password: true,
        status: true,
      },
    });

    const passwordMatches = user
      ? await bcrypt.compare(input.password, user.password)
      : false;
    if (!user || !passwordMatches) {
      throw new UnauthorizedException(invalidCredentialsMessage);
    }

    if (user.status === UserStatus.SUSPENDED) {
      throw new ForbiddenException('This account is suspended');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const tokens = await this.createTokenPair(user);
    return {
      ...tokens,
      user: this.toPublicUser(user),
    };
  }

  async refresh(input: RefreshDTO): Promise<{ accessToken: string }> {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(input.refreshToken, {
        secret: this.config.getOrThrow<string>('REFRESH_TOKEN_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (
      !payload ||
      typeof payload.sub !== 'string' ||
      (payload.email !== null && typeof payload.email !== 'string') ||
      !Object.values(UserRole).includes(payload.role)
    ) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (user.status === UserStatus.SUSPENDED) {
      throw new ForbiddenException('This account is suspended');
    }

    return {
      accessToken: await this.signAccessToken({
        sub: user.id,
        email: user.email,
        role: user.role,
      }),
    };
  }

  async verifyEmail(
    input: VerifyEmailDTO,
  ): Promise<{ data: { emailVerified: boolean }; message: string }> {
    const token = await this.prisma.verificationToken.findUnique({
      where: { token: sha256(input.token) },
      select: { id: true, type: true, expiresAt: true, userId: true },
    });

    if (
      !token ||
      token.type !== TokenType.VERIFY_EMAIL ||
      token.expiresAt <= new Date()
    ) {
      throw new BadRequestException(
        'This verification link is invalid or has expired. Sign in and ask for a new one.',
      );
    }

    // Record the verification and retire every link sent to this account.
    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.updateMany({
        where: { id: token.userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      });
      await transaction.verificationToken.deleteMany({
        where: { userId: token.userId, type: TokenType.VERIFY_EMAIL },
      });
    });
    return {
      data: { emailVerified: true },
      message: 'Email verified successfully',
    };
  }

  async forgotPassword(
    input: ForgotPasswordDTO,
  ): Promise<{ data: null; message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true, email: true, name: true },
    });

    if (user) {
      const rawToken = randomToken();
      await this.prisma.verificationToken.create({
        data: {
          token: sha256(rawToken),
          type: TokenType.RESET_PASSWORD,
          userId: user.id,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });

      const resetUrl = new URL(
        '/reset-password',
        this.config.getOrThrow<string>('FRONTEND_URL'),
      );
      resetUrl.searchParams.set('token', rawToken);

      // The reset link is a credential: only print it for local testing.
      if (this.config.get<string>('NODE_ENV') !== 'production') {
        this.logger.log(`Password reset link: ${resetUrl.toString()}`);
      }
      await this.mail.send(
        user.email,
        mailTemplates.resetPassword(user.name, resetUrl.toString()),
      );
    }

    return { data: null, message: genericForgotPasswordMessage };
  }

  async resetPassword(
    input: ResetPasswordDTO,
  ): Promise<{ data: null; message: string }> {
    const token = await this.prisma.verificationToken.findUnique({
      where: { token: sha256(input.token) },
      select: { id: true, userId: true, type: true, expiresAt: true },
    });

    if (
      !token ||
      token.type !== TokenType.RESET_PASSWORD ||
      token.expiresAt <= new Date()
    ) {
      throw new BadRequestException('Reset token is invalid or expired');
    }

    const password = await bcrypt.hash(input.newPassword, 12);
    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: token.userId },
        data: { password },
      });
      await transaction.verificationToken.deleteMany({
        where: { userId: token.userId, type: TokenType.RESET_PASSWORD },
      });
    });

    return { data: null, message: 'Password reset successfully' };
  }

  private async createTokenPair(user: PublicUser) {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(payload, {
        secret: this.config.getOrThrow<string>('ACCESS_TOKEN_SECRET'),
        expiresIn: this.expirationInSeconds(
          this.config.getOrThrow<string>('ACCESS_TOKEN_EXPIRES'),
        ),
      }),
      this.jwt.signAsync(payload, {
        secret: this.config.getOrThrow<string>('REFRESH_TOKEN_SECRET'),
        expiresIn: this.expirationInSeconds(
          this.config.getOrThrow<string>('REFRESH_TOKEN_EXPIRES'),
        ),
      }),
    ]);

    return { accessToken, refreshToken };
  }

  private async signAccessToken(payload: JwtPayload): Promise<string> {
    return this.jwt.signAsync(payload, {
      secret: this.config.getOrThrow<string>('ACCESS_TOKEN_SECRET'),
      expiresIn: this.expirationInSeconds(
        this.config.getOrThrow<string>('ACCESS_TOKEN_EXPIRES'),
      ),
    });
  }

  private expirationInSeconds(duration: string): number {
    const match = /^([1-9]\d*)([smhd])$/.exec(duration);
    if (!match) {
      throw new Error('Invalid JWT expiration configuration');
    }

    const amount = Number(match[1]);
    const multiplier = { s: 1, m: 60, h: 3600, d: 86400 }[match[2]];
    if (multiplier === undefined) {
      throw new Error('Invalid JWT expiration configuration');
    }
    return amount * multiplier;
  }

  private toPublicUser(user: PublicUser): PublicUserView {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      avatarUrl: user.avatarUrl,
      language: user.language,
      emailVerifiedAt: user.emailVerifiedAt,
      emailVerified: !!user.emailVerifiedAt,
      // A phone-only account has no address to verify.
      emailVerificationRequired:
        !!user.email && this.verificationRequired(user.role),
    };
  }
}
