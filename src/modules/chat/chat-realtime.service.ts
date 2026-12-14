import { Injectable } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import { CHAT_EVENTS, CHAT_ROOMS } from './chat.constants';

/**
 * Thin wrapper around the socket.io namespace so services can push events
 * without depending on the gateway. Every call is a no-op until the gateway
 * is up (unit tests, serverless deployments), and REST stays the source of truth.
 */
@Injectable()
export class ChatRealtimeService {
  private server: Namespace | null = null;

  attach(server: Namespace) {
    this.server = server;
  }

  emit(
    rooms: string[],
    event: string,
    payload: unknown,
    exceptSocketId?: string,
  ) {
    if (!this.server || rooms.length === 0) return;
    const target = this.server.to(rooms);
    if (exceptSocketId) {
      target.except(exceptSocketId).emit(event, payload);
    } else {
      target.emit(event, payload);
    }
  }

  broadcast(event: string, payload: unknown) {
    this.server?.emit(event, payload);
  }

  /** Number of open staff sockets: drives the "online" dot in the widget. */
  staffOnline(): boolean {
    return (this.server?.adapter.rooms.get(CHAT_ROOMS.staff)?.size ?? 0) > 0;
  }

  onlineUserIds(userIds: string[]): Set<string> {
    const rooms = this.server?.adapter.rooms;
    return new Set(
      rooms ? userIds.filter((id) => rooms.has(CHAT_ROOMS.user(id))) : [],
    );
  }

  presencePayload() {
    return { staffOnline: this.staffOnline() };
  }

  broadcastPresence() {
    this.broadcast(CHAT_EVENTS.presence, this.presencePayload());
  }
}
