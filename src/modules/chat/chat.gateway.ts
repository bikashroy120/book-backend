import { Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { SkipThrottle } from '@nestjs/throttler';
import type { Namespace, Socket } from 'socket.io';
import { Public } from '../../common/decorators/public.decorator';
import { CHAT_EVENTS, CHAT_ROOMS } from './chat.constants';
import { ChatIdentityService, type ChatActor } from './chat-identity.service';
import { ChatRealtimeService } from './chat-realtime.service';
import { ChatService, chatActorKey } from './chat.service';

type ChatSocketData = {
  actor?: ChatActor;
  typingAccess?: Map<string, string[] | null>;
  typingSentAt?: Map<string, number>;
};
type ChatSocket = Socket<
  Record<string, (...args: unknown[]) => void>,
  Record<string, (...args: unknown[]) => void>,
  Record<string, never>,
  ChatSocketData
>;

const TYPING_INTERVAL_MS = 1500;
const TYPING_CACHE_LIMIT = 50;

/**
 * Realtime push for the chat. Clients authenticate in the handshake with
 * `auth: { token }` (access token) or `auth: { guestToken }`. Every socket joins
 * its own room (user:<id> / guest:<id>); staff also join "staff". Messages are
 * still sent over REST — the socket only delivers events and typing signals.
 */
@Public()
@SkipThrottle()
@WebSocketGateway({ namespace: '/chat' })
export class ChatGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(ChatGateway.name);

  @WebSocketServer()
  private server!: Namespace;

  constructor(
    private readonly identity: ChatIdentityService,
    private readonly realtime: ChatRealtimeService,
    private readonly chat: ChatService,
  ) {}

  afterInit(server: Namespace) {
    this.realtime.attach(server);
  }

  async handleConnection(socket: ChatSocket) {
    const auth = (socket.handshake.auth ?? {}) as {
      token?: unknown;
      guestToken?: unknown;
    };
    let actor: ChatActor | null = null;
    try {
      actor = await this.identity.resolve({
        authorization:
          typeof auth.token === 'string' && auth.token
            ? `Bearer ${auth.token}`
            : null,
        guestToken:
          typeof auth.guestToken === 'string' ? auth.guestToken : null,
      });
    } catch {
      actor = null;
    }
    if (!actor) {
      socket.emit('chat:error', { message: 'unauthorized' });
      socket.disconnect(true);
      return;
    }

    socket.data.actor = actor;
    socket.data.typingAccess = new Map();
    socket.data.typingSentAt = new Map();

    if (actor.kind === 'guest') {
      await socket.join(CHAT_ROOMS.guest(actor.id));
    } else {
      await socket.join(CHAT_ROOMS.user(actor.id));
      if (actor.isStaff) {
        const firstStaffSocket = !this.realtime.staffOnline();
        await socket.join(CHAT_ROOMS.staff);
        this.emitTeamPresence(actor.id, true);
        if (firstStaffSocket) this.realtime.broadcastPresence();
      }
    }

    socket.on('chat:typing', (payload: unknown) => {
      void this.onTyping(socket, payload);
    });
    socket.emit(CHAT_EVENTS.presence, this.realtime.presencePayload());
  }

  handleDisconnect(socket: ChatSocket) {
    const actor = socket.data.actor;
    if (actor?.kind !== 'user' || !actor.isStaff) return;
    // socket.io has already removed the socket from its rooms here.
    if (!this.server.adapter.rooms.has(CHAT_ROOMS.user(actor.id))) {
      this.emitTeamPresence(actor.id, false);
    }
    if (!this.realtime.staffOnline()) this.realtime.broadcastPresence();
  }

  private emitTeamPresence(userId: string, online: boolean) {
    this.realtime.emit([CHAT_ROOMS.staff], 'chat:team-presence', {
      userId,
      online,
    });
  }

  private async onTyping(socket: ChatSocket, payload: unknown) {
    const actor = socket.data.actor;
    const conversationId =
      typeof payload === 'object' && payload !== null
        ? (payload as { conversationId?: unknown }).conversationId
        : undefined;
    if (
      !actor ||
      typeof conversationId !== 'string' ||
      conversationId.length > 40
    ) {
      return;
    }

    const sentAt = socket.data.typingSentAt!;
    const now = Date.now();
    if (now - (sentAt.get(conversationId) ?? 0) < TYPING_INTERVAL_MS) return;
    sentAt.set(conversationId, now);

    const cache = socket.data.typingAccess!;
    let rooms = cache.get(conversationId);
    if (rooms === undefined) {
      try {
        rooms = await this.chat.typingRooms(actor, conversationId);
      } catch (error) {
        this.logger.warn(`Typing check failed: ${String(error)}`);
        rooms = null;
      }
      if (cache.size >= TYPING_CACHE_LIMIT) cache.clear();
      cache.set(conversationId, rooms);
    }
    if (!rooms) return;

    this.realtime.emit(
      rooms,
      CHAT_EVENTS.typing,
      {
        conversationId,
        actorId: chatActorKey(actor),
        name: actor.name,
        isStaff: actor.kind === 'user' && actor.isStaff,
      },
      socket.id,
    );
  }
}
