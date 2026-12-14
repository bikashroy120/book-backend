import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { UserRole, UserStatus } from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { randomToken, sha256 } from '../../common/utils/crypto';
import type { JwtPayload } from '../../common/types/auth-user';
import { isChatStaffRole } from './chat.constants';

export type ChatUserActor = {
  kind: 'user';
  id: string;
  role: UserRole;
  name: string;
  avatarUrl: string | null;
  isStaff: boolean;
};

export type ChatGuestActor = {
  kind: 'guest';
  id: string;
  name: string;
};

export type ChatActor = ChatUserActor | ChatGuestActor;

export type ChatCredentials = {
  authorization?: string | null;
  guestToken?: string | null;
};

export type GuestProfileInput = {
  name?: string;
  email?: string;
  phone?: string;
};

/** Guests have no account, so they get a short readable label. */
export function guestDisplayName(guest: { id: string; name: string | null }) {
  return guest.name?.trim() || `Visitor ${guest.id.slice(-4).toUpperCase()}`;
}

/**
 * Works out who is chatting: a signed-in user (Bearer access token) or an
 * anonymous visitor (random guest token the browser keeps). Only the token's
 * SHA-256 hash is stored, so a database leak does not expose guest sessions.
 */
@Injectable()
export class ChatIdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async resolve(credentials: ChatCredentials): Promise<ChatActor | null> {
    const bearer = this.bearerToken(credentials.authorization);
    if (bearer) return this.fromAccessToken(bearer);

    const guestToken = credentials.guestToken?.trim();
    if (guestToken) return this.fromGuestToken(guestToken);
    return null;
  }

  async require(credentials: ChatCredentials): Promise<ChatActor> {
    const actor = await this.resolve(credentials);
    if (!actor) {
      throw new UnauthorizedException('Start a chat session first');
    }
    return actor;
  }

  async fromAccessToken(token: string): Promise<ChatUserActor> {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token, {
        secret: this.config.getOrThrow<string>('ACCESS_TOKEN_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
    return this.userActor(payload.sub);
  }

  async userActor(userId: string): Promise<ChatUserActor> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        role: true,
        avatarUrl: true,
        status: true,
      },
    });
    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException('Account is not active');
    }
    return {
      kind: 'user',
      id: user.id,
      role: user.role,
      name: user.name,
      avatarUrl: user.avatarUrl,
      isStaff: isChatStaffRole(user.role),
    };
  }

  async fromGuestToken(token: string): Promise<ChatGuestActor> {
    const guest = await this.prisma.chatGuest.findUnique({
      where: { tokenHash: sha256(token) },
      select: { id: true, name: true },
    });
    if (!guest) {
      throw new UnauthorizedException('Chat session expired');
    }
    return { kind: 'guest', id: guest.id, name: guestDisplayName(guest) };
  }

  async createGuest(profile: GuestProfileInput = {}) {
    const guestToken = randomToken(32);
    const guest = await this.prisma.chatGuest.create({
      data: {
        tokenHash: sha256(guestToken),
        name: profile.name?.trim() || null,
        email: profile.email?.trim().toLowerCase() || null,
        phone: profile.phone?.trim() || null,
      },
      select: { id: true, name: true, email: true, phone: true },
    });
    return {
      guestId: guest.id,
      guestToken,
      profile: { ...guest, displayName: guestDisplayName(guest) },
    };
  }

  private bearerToken(header?: string | null) {
    const [type, token] = header?.split(' ') ?? [];
    return type === 'Bearer' && token ? token : null;
  }
}
