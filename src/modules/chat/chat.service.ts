import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  ChatConversationStatus,
  ChatConversationType,
  ChatSenderType,
  Prisma,
  UserStatus,
} from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { pageMeta, pageSkip } from '../../common/utils/pagination';
import {
  ALL_STAFF_GROUP_TITLE,
  CHAT_EVENTS,
  CHAT_IDLE_GUEST_DAYS,
  CHAT_MESSAGE_PAGE,
  CHAT_ROOMS,
  CHAT_STAFF_ROLES,
} from './chat.constants';
import {
  guestDisplayName,
  type ChatActor,
  type ChatUserActor,
} from './chat-identity.service';
import { ChatRealtimeService } from './chat-realtime.service';
import type {
  ChatAttachmentDTO,
  ChatInboxQueryDTO,
  ChatMessagesQueryDTO,
  CreateChatGroupDTO,
  GuestProfileDTO,
  SendChatMessageDTO,
  UpdateChatGroupDTO,
  UpdateSupportConversationDTO,
} from './dto/chat.dto';

const ALL_STAFF_GROUP_ID = 'chat-all-staff';
const ALL_STAFF_SYNC_MS = 60_000;

const chatUserSelect = {
  id: true,
  name: true,
  role: true,
  avatarUrl: true,
} satisfies Prisma.UserSelect;

const messageInclude = {
  senderUser: { select: chatUserSelect },
} satisfies Prisma.ChatMessageInclude;

const supportInclude = {
  customer: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      avatarUrl: true,
      createdAt: true,
    },
  },
  guest: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      lastSeenAt: true,
      createdAt: true,
    },
  },
  assignedTo: { select: chatUserSelect },
} satisfies Prisma.ChatConversationInclude;

const threadInclude = {
  participants: {
    select: {
      userId: true,
      unreadCount: true,
      lastReadAt: true,
      user: { select: chatUserSelect },
    },
    orderBy: { joinedAt: 'asc' },
  },
} satisfies Prisma.ChatConversationInclude;

type MessageRow = Prisma.ChatMessageGetPayload<{
  include: typeof messageInclude;
}>;
type SupportRow = Prisma.ChatConversationGetPayload<{
  include: typeof supportInclude;
}>;
type ThreadRow = Prisma.ChatConversationGetPayload<{
  include: typeof threadInclude;
}>;
type ChatGuestRef = { id: string; name: string | null } | null;
type ConversationAccess = {
  id: string;
  type: ChatConversationType;
  customerId: string | null;
  guestId: string | null;
  archivedAt: Date | null;
  guest: ChatGuestRef;
};

export type ChatAttachment = { url: string; name: string };

/** The id the frontend compares with `currentActorId` to place bubbles. */
export const chatActorKey = (actor: ChatActor) =>
  actor.kind === 'guest' ? `guest:${actor.id}` : actor.id;

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly cloudinaryPrefix: string;
  private allStaffSyncedAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: ChatRealtimeService,
    config: ConfigService,
  ) {
    const cloudName = config.get<string>('CLOUDINARY_CLOUD_NAME') ?? '';
    this.cloudinaryPrefix = `https://res.cloudinary.com/${cloudName}/`;
  }

  // ===================================================================
  // Customer / guest side (support chat)
  // ===================================================================

  async getMySupport(actor: ChatActor) {
    this.assertCustomer(actor);
    const conversation = await this.prisma.chatConversation.findUnique({
      where: this.ownerWhere(actor),
      include: supportInclude,
    });
    const page = conversation
      ? await this.pageMessages(conversation.id, conversation.guest, {})
      : { messages: [], hasMore: false };
    const guest =
      actor.kind === 'guest'
        ? await this.prisma.chatGuest.findUnique({
            where: { id: actor.id },
            select: { id: true, name: true, email: true, phone: true },
          })
        : null;

    return {
      actorId: chatActorKey(actor),
      conversation: conversation
        ? this.serializeSupport(conversation, false)
        : null,
      messages: page.messages,
      hasMore: page.hasMore,
      guest: guest ? { ...guest, displayName: guestDisplayName(guest) } : null,
      ...this.realtime.presencePayload(),
    };
  }

  async listMySupportMessages(actor: ChatActor, query: ChatMessagesQueryDTO) {
    this.assertCustomer(actor);
    const conversation = await this.prisma.chatConversation.findUnique({
      where: this.ownerWhere(actor),
      select: { id: true, guest: { select: { id: true, name: true } } },
    });
    if (!conversation) return { messages: [], hasMore: false };
    return this.pageMessages(conversation.id, conversation.guest, query);
  }

  async sendSupportMessage(actor: ChatActor, input: SendChatMessageDTO) {
    this.assertCustomer(actor);
    const content = this.cleanContent(input);
    const owner = this.ownerWhere(actor);
    const sourcePage = input.sourcePage?.trim() || null;

    let conversation = await this.prisma.chatConversation.findUnique({
      where: owner,
      select: { id: true },
    });
    if (!conversation) {
      try {
        conversation = await this.prisma.chatConversation.create({
          data: {
            type: ChatConversationType.SUPPORT,
            ...owner,
            sourcePage,
          },
          select: { id: true },
        });
      } catch (error) {
        // Two tabs sent the first message at once: use the winner's row.
        if (!this.isUniqueViolation(error)) throw error;
        conversation = await this.prisma.chatConversation.findUniqueOrThrow({
          where: owner,
          select: { id: true },
        });
      }
    }

    const now = new Date();
    const [message, updated] = await this.prisma.$transaction([
      this.prisma.chatMessage.create({
        data: {
          conversationId: conversation.id,
          senderType:
            actor.kind === 'guest'
              ? ChatSenderType.GUEST
              : ChatSenderType.CUSTOMER,
          senderUserId: actor.kind === 'user' ? actor.id : null,
          senderName: actor.name,
          text: content.text,
          attachments: content.attachmentsJson,
          createdAt: now,
        },
        include: messageInclude,
      }),
      this.prisma.chatConversation.update({
        where: { id: conversation.id },
        data: {
          status: ChatConversationStatus.OPEN,
          lastMessageAt: now,
          lastMessagePreview: content.preview,
          staffUnreadCount: { increment: 1 },
          customerUnreadCount: 0,
          customerLastReadAt: now,
          ...(sourcePage ? { sourcePage } : {}),
        },
        include: supportInclude,
      }),
    ]);
    if (actor.kind === 'guest') {
      await this.prisma.chatGuest.update({
        where: { id: actor.id },
        data: { lastSeenAt: now },
      });
    }

    const serialized = this.serializeMessage(message, updated.guest);
    this.publishSupport(updated, serialized);
    return {
      message: serialized,
      conversation: this.serializeSupport(updated, false),
    };
  }

  async markMySupportRead(actor: ChatActor) {
    this.assertCustomer(actor);
    const conversation = await this.prisma.chatConversation.findUnique({
      where: this.ownerWhere(actor),
      select: {
        id: true,
        customerUnreadCount: true,
        guestId: true,
        customerId: true,
      },
    });
    if (!conversation) return { readAt: null };
    if (conversation.customerUnreadCount === 0) return { readAt: null };

    const readAt = new Date();
    await this.prisma.chatConversation.update({
      where: { id: conversation.id },
      data: { customerUnreadCount: 0, customerLastReadAt: readAt },
    });
    this.realtime.emit(this.supportRooms(conversation), CHAT_EVENTS.read, {
      conversationId: conversation.id,
      side: 'customer',
      readAt: readAt.toISOString(),
    });
    return { readAt };
  }

  async updateGuestProfile(actor: ChatActor, input: GuestProfileDTO) {
    if (actor.kind !== 'guest') {
      throw new BadRequestException(
        'Signed-in users manage their details from the profile page',
      );
    }
    const guest = await this.prisma.chatGuest.update({
      where: { id: actor.id },
      data: {
        ...(input.name !== undefined ? { name: input.name || null } : {}),
        ...(input.email !== undefined
          ? { email: input.email ? input.email.toLowerCase() : null }
          : {}),
        ...(input.phone !== undefined ? { phone: input.phone || null } : {}),
      },
      select: { id: true, name: true, email: true, phone: true },
    });

    const conversation = await this.prisma.chatConversation.findUnique({
      where: { guestId: guest.id },
      include: supportInclude,
    });
    if (conversation) {
      this.realtime.emit([CHAT_ROOMS.staff], CHAT_EVENTS.conversation, {
        conversation: this.serializeSupport(conversation, true),
      });
    }
    return { ...guest, displayName: guestDisplayName(guest) };
  }

  // ===================================================================
  // Staff side: support inbox
  // ===================================================================

  async summary(user: ChatUserActor) {
    const [support, open, unassigned, threads] = await Promise.all([
      this.prisma.chatConversation.aggregate({
        where: { type: ChatConversationType.SUPPORT },
        _sum: { staffUnreadCount: true },
      }),
      this.prisma.chatConversation.count({
        where: {
          type: ChatConversationType.SUPPORT,
          status: ChatConversationStatus.OPEN,
        },
      }),
      this.prisma.chatConversation.count({
        where: {
          type: ChatConversationType.SUPPORT,
          status: ChatConversationStatus.OPEN,
          assignedToId: null,
        },
      }),
      this.prisma.chatParticipant.aggregate({
        where: { userId: user.id, conversation: { archivedAt: null } },
        _sum: { unreadCount: true },
      }),
    ]);
    const supportUnread = support._sum.staffUnreadCount ?? 0;
    const teamUnread = threads._sum.unreadCount ?? 0;
    return {
      supportUnread,
      teamUnread,
      totalUnread: supportUnread + teamUnread,
      openConversations: open,
      unassignedConversations: unassigned,
      ...this.realtime.presencePayload(),
    };
  }

  async inbox(user: ChatUserActor, query: ChatInboxQueryDTO) {
    const { page, limit, skip, take } = pageSkip(query.page, query.limit);
    const where: Prisma.ChatConversationWhereInput = {
      type: ChatConversationType.SUPPORT,
    };
    if (query.status && query.status !== 'ALL') where.status = query.status;
    if (query.filter === 'mine') where.assignedToId = user.id;
    if (query.filter === 'unassigned') where.assignedToId = null;
    if (query.filter === 'unread') where.staffUnreadCount = { gt: 0 };

    const search = query.search?.trim();
    if (search) {
      const contains = { contains: search, mode: 'insensitive' as const };
      where.OR = [
        { customer: { is: { name: contains } } },
        { customer: { is: { email: contains } } },
        { customer: { is: { phone: contains } } },
        { guest: { is: { name: contains } } },
        { guest: { is: { email: contains } } },
        { guest: { is: { phone: contains } } },
        { lastMessagePreview: contains },
      ];
    }

    const [rows, total] = await Promise.all([
      this.prisma.chatConversation.findMany({
        where,
        include: supportInclude,
        orderBy: { lastMessageAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.chatConversation.count({ where }),
    ]);
    return {
      data: rows.map((row) => this.serializeSupport(row, true)),
      meta: pageMeta(page, limit, total),
    };
  }

  async getSupportForStaff(id: string) {
    const conversation = await this.findSupport(id);
    return this.serializeSupport(conversation, true);
  }

  async updateSupport(
    user: ChatUserActor,
    id: string,
    input: UpdateSupportConversationDTO,
  ) {
    await this.findSupport(id);
    const data: Prisma.ChatConversationUncheckedUpdateInput = {};
    if (input.status) data.status = input.status;
    if (input.assignedToId !== undefined) {
      if (input.assignedToId)
        await this.assertActiveStaff([input.assignedToId]);
      data.assignedToId = input.assignedToId;
    }
    if (Object.keys(data).length === 0) {
      throw new BadRequestException('Nothing to update');
    }

    const updated = await this.prisma.chatConversation.update({
      where: { id },
      data,
      include: supportInclude,
    });
    this.logger.log(
      `Support chat ${id} updated by ${user.id}: ${JSON.stringify(input)}`,
    );
    this.publishSupportConversation(updated);
    return this.serializeSupport(updated, true);
  }

  // ===================================================================
  // Staff side: team directory, groups, direct chats
  // ===================================================================

  async team(user: ChatUserActor) {
    const staff = await this.prisma.user.findMany({
      where: { role: { in: CHAT_STAFF_ROLES }, status: UserStatus.ACTIVE },
      select: { ...chatUserSelect, jobTitle: true },
      orderBy: { name: 'asc' },
    });
    const online = this.realtime.onlineUserIds(staff.map((s) => s.id));
    return staff.map((member) => ({
      ...member,
      online: online.has(member.id),
      isMe: member.id === user.id,
    }));
  }

  async threads(user: ChatUserActor) {
    await this.syncAllStaffGroup();
    const rows = await this.prisma.chatConversation.findMany({
      where: {
        type: { in: [ChatConversationType.GROUP, ChatConversationType.DIRECT] },
        archivedAt: null,
        participants: { some: { userId: user.id } },
      },
      include: threadInclude,
      orderBy: { lastMessageAt: 'desc' },
    });
    return rows.map((row) => this.serializeThread(row, user.id));
  }

  async createGroup(user: ChatUserActor, input: CreateChatGroupDTO) {
    const memberIds = [...new Set([user.id, ...input.memberIds])];
    if (memberIds.length < 2) {
      throw new BadRequestException('Pick at least one other staff member');
    }
    await this.assertActiveStaff(memberIds);

    const group = await this.prisma.chatConversation.create({
      data: {
        type: ChatConversationType.GROUP,
        title: input.title,
        createdById: user.id,
        lastMessagePreview: null,
        participants: {
          createMany: { data: memberIds.map((userId) => ({ userId })) },
        },
      },
      include: threadInclude,
    });
    this.publishThread(group);
    return this.serializeThread(group, user.id);
  }

  async updateGroup(
    user: ChatUserActor,
    id: string,
    input: UpdateChatGroupDTO,
  ) {
    const group = await this.findGroup(id);
    if (group.isAllStaff && input.memberIds) {
      throw new BadRequestException(
        'Members of the all-staff group are managed automatically',
      );
    }
    const before = group.participants.map((p) => p.userId);
    let removed: string[] = [];

    await this.prisma.$transaction(async (tx) => {
      if (input.title) {
        await tx.chatConversation.update({
          where: { id },
          data: { title: input.title },
        });
      }
      if (input.memberIds) {
        const next = [...new Set([user.id, ...input.memberIds])];
        if (next.length < 2) {
          throw new BadRequestException('A group needs at least two members');
        }
        await this.assertActiveStaff(next, tx);
        removed = before.filter((memberId) => !next.includes(memberId));
        const added = next.filter((memberId) => !before.includes(memberId));
        if (removed.length) {
          await tx.chatParticipant.deleteMany({
            where: { conversationId: id, userId: { in: removed } },
          });
        }
        if (added.length) {
          await tx.chatParticipant.createMany({
            data: added.map((userId) => ({ conversationId: id, userId })),
            skipDuplicates: true,
          });
        }
      }
    });

    const updated = await this.findGroup(id);
    this.publishThread(updated);
    if (removed.length) {
      this.realtime.emit(
        removed.map(CHAT_ROOMS.user),
        CHAT_EVENTS.threadRemoved,
        { conversationId: id },
      );
    }
    return this.serializeThread(updated, user.id);
  }

  async deleteGroup(id: string) {
    const group = await this.findGroup(id);
    if (group.isAllStaff) {
      throw new BadRequestException('The all-staff group cannot be deleted');
    }
    await this.prisma.chatConversation.update({
      where: { id },
      data: { archivedAt: new Date() },
    });
    this.realtime.emit(
      group.participants.map((p) => CHAT_ROOMS.user(p.userId)),
      CHAT_EVENTS.threadRemoved,
      { conversationId: id },
    );
    return { id, deleted: true };
  }

  async startDirect(user: ChatUserActor, otherId: string) {
    if (otherId === user.id) {
      throw new BadRequestException('You cannot start a chat with yourself');
    }
    await this.assertActiveStaff([otherId]);
    const directKey = [user.id, otherId].sort().join(':');

    let conversation = await this.prisma.chatConversation.findUnique({
      where: { directKey },
      include: threadInclude,
    });
    if (!conversation) {
      try {
        conversation = await this.prisma.chatConversation.create({
          data: {
            type: ChatConversationType.DIRECT,
            directKey,
            createdById: user.id,
            participants: {
              createMany: {
                data: [{ userId: user.id }, { userId: otherId }],
              },
            },
          },
          include: threadInclude,
        });
      } catch (error) {
        if (!this.isUniqueViolation(error)) throw error;
        conversation = await this.prisma.chatConversation.findUniqueOrThrow({
          where: { directKey },
          include: threadInclude,
        });
      }
    }
    return this.serializeThread(conversation, user.id);
  }

  // ===================================================================
  // Staff side: messages in any conversation they can see
  // ===================================================================

  async listMessages(
    user: ChatUserActor,
    conversationId: string,
    query: ChatMessagesQueryDTO,
  ) {
    const conversation = await this.assertStaffAccess(user, conversationId);
    return this.pageMessages(conversation.id, conversation.guest, query);
  }

  async sendMessage(
    user: ChatUserActor,
    conversationId: string,
    input: SendChatMessageDTO,
  ) {
    const conversation = await this.assertStaffAccess(user, conversationId);
    if (conversation.archivedAt) {
      throw new BadRequestException('This group has been deleted');
    }
    const content = this.cleanContent(input);
    const now = new Date();
    const messageData = {
      conversationId,
      senderType: ChatSenderType.STAFF,
      senderUserId: user.id,
      senderName: user.name,
      text: content.text,
      attachments: content.attachmentsJson,
      createdAt: now,
    };

    if (conversation.type === ChatConversationType.SUPPORT) {
      const current = await this.prisma.chatConversation.findUniqueOrThrow({
        where: { id: conversationId },
        select: { assignedToId: true },
      });
      const [message, updated] = await this.prisma.$transaction([
        this.prisma.chatMessage.create({
          data: messageData,
          include: messageInclude,
        }),
        this.prisma.chatConversation.update({
          where: { id: conversationId },
          data: {
            lastMessageAt: now,
            lastMessagePreview: content.preview,
            customerUnreadCount: { increment: 1 },
            staffUnreadCount: 0,
            staffLastReadAt: now,
            status: ChatConversationStatus.OPEN,
            // The first staff member to answer picks the chat up.
            ...(current.assignedToId ? {} : { assignedToId: user.id }),
          },
          include: supportInclude,
        }),
      ]);
      const serialized = this.serializeMessage(message, updated.guest);
      this.publishSupport(updated, serialized);
      return { message: serialized };
    }

    if (conversation.id === ALL_STAFF_GROUP_ID) {
      await this.syncAllStaffGroup(true);
    }
    const [message] = await this.prisma.$transaction([
      this.prisma.chatMessage.create({
        data: messageData,
        include: messageInclude,
      }),
      this.prisma.chatConversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: now, lastMessagePreview: content.preview },
      }),
      this.prisma.chatParticipant.updateMany({
        where: { conversationId, userId: { not: user.id } },
        data: { unreadCount: { increment: 1 } },
      }),
      this.prisma.chatParticipant.updateMany({
        where: { conversationId, userId: user.id },
        data: { unreadCount: 0, lastReadAt: now },
      }),
    ]);
    const serialized = this.serializeMessage(message, null);
    const rooms = await this.threadRooms(conversationId);
    this.realtime.emit(rooms, CHAT_EVENTS.message, {
      conversationId,
      conversationType: conversation.type,
      preview: content.preview,
      lastMessageAt: now.toISOString(),
      message: serialized,
    });
    return { message: serialized };
  }

  async markRead(user: ChatUserActor, conversationId: string) {
    const conversation = await this.assertStaffAccess(user, conversationId);
    const readAt = new Date();

    if (conversation.type === ChatConversationType.SUPPORT) {
      const { count } = await this.prisma.chatConversation.updateMany({
        where: { id: conversationId, staffUnreadCount: { gt: 0 } },
        data: { staffUnreadCount: 0, staffLastReadAt: readAt },
      });
      if (count > 0) {
        this.realtime.emit(this.supportRooms(conversation), CHAT_EVENTS.read, {
          conversationId,
          side: 'staff',
          readAt: readAt.toISOString(),
        });
      }
      return { readAt: count > 0 ? readAt : null };
    }

    const { count } = await this.prisma.chatParticipant.updateMany({
      where: { conversationId, userId: user.id, unreadCount: { gt: 0 } },
      data: { unreadCount: 0, lastReadAt: readAt },
    });
    if (count > 0) {
      this.realtime.emit(
        await this.threadRooms(conversationId),
        CHAT_EVENTS.read,
        { conversationId, userId: user.id, readAt: readAt.toISOString() },
      );
    }
    return { readAt: count > 0 ? readAt : null };
  }

  /** Rooms that should see `actor` typing in a conversation, or null if not allowed. */
  async typingRooms(actor: ChatActor, conversationId: string) {
    const conversation = await this.prisma.chatConversation.findUnique({
      where: { id: conversationId },
      select: {
        id: true,
        type: true,
        customerId: true,
        guestId: true,
        archivedAt: true,
      },
    });
    if (!conversation || conversation.archivedAt) return null;

    if (conversation.type === ChatConversationType.SUPPORT) {
      const allowed =
        actor.kind === 'guest'
          ? conversation.guestId === actor.id
          : actor.isStaff || conversation.customerId === actor.id;
      return allowed ? this.supportRooms(conversation) : null;
    }
    if (actor.kind !== 'user' || !actor.isStaff) return null;
    const rooms = await this.threadRooms(conversationId);
    return rooms.includes(CHAT_ROOMS.user(actor.id)) ? rooms : null;
  }

  // ===================================================================
  // Housekeeping
  // ===================================================================

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async removeIdleGuests() {
    const cutoff = new Date(Date.now() - CHAT_IDLE_GUEST_DAYS * 86_400_000);
    const { count } = await this.prisma.chatGuest.deleteMany({
      where: { createdAt: { lt: cutoff }, conversation: { is: null } },
    });
    if (count) this.logger.log(`Removed ${count} idle chat guests`);
  }

  // ===================================================================
  // Helpers
  // ===================================================================

  private assertCustomer(actor: ChatActor) {
    if (actor.kind === 'user' && actor.isStaff) {
      throw new ForbiddenException(
        'Staff members answer support chats from the dashboard inbox',
      );
    }
  }

  private ownerWhere(actor: ChatActor) {
    return actor.kind === 'guest'
      ? { guestId: actor.id }
      : { customerId: actor.id };
  }

  private async assertStaffAccess(
    user: ChatUserActor,
    conversationId: string,
  ): Promise<ConversationAccess> {
    const conversation = await this.prisma.chatConversation.findUnique({
      where: { id: conversationId },
      select: {
        id: true,
        type: true,
        customerId: true,
        guestId: true,
        archivedAt: true,
        guest: { select: { id: true, name: true } },
        participants: { where: { userId: user.id }, select: { id: true } },
      },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');
    if (
      conversation.type !== ChatConversationType.SUPPORT &&
      conversation.participants.length === 0
    ) {
      // Do not reveal other people's private groups.
      throw new NotFoundException('Conversation not found');
    }
    return conversation;
  }

  private async assertActiveStaff(
    userIds: string[],
    client: Prisma.TransactionClient = this.prisma,
  ) {
    const count = await client.user.count({
      where: {
        id: { in: userIds },
        role: { in: CHAT_STAFF_ROLES },
        status: UserStatus.ACTIVE,
      },
    });
    if (count !== new Set(userIds).size) {
      throw new BadRequestException(
        'Only active admin, moderator or worker accounts can be added',
      );
    }
  }

  private async findSupport(id: string): Promise<SupportRow> {
    const conversation = await this.prisma.chatConversation.findFirst({
      where: { id, type: ChatConversationType.SUPPORT },
      include: supportInclude,
    });
    if (!conversation) throw new NotFoundException('Conversation not found');
    return conversation;
  }

  private async findGroup(id: string): Promise<ThreadRow> {
    const group = await this.prisma.chatConversation.findFirst({
      where: { id, type: ChatConversationType.GROUP, archivedAt: null },
      include: threadInclude,
    });
    if (!group) throw new NotFoundException('Group not found');
    return group;
  }

  /** Keep the built-in all-staff group in step with the staff list. */
  private async syncAllStaffGroup(force = false) {
    if (!force && Date.now() - this.allStaffSyncedAt < ALL_STAFF_SYNC_MS) {
      return;
    }
    this.allStaffSyncedAt = Date.now();

    await this.prisma.chatConversation.upsert({
      where: { id: ALL_STAFF_GROUP_ID },
      update: {},
      create: {
        id: ALL_STAFF_GROUP_ID,
        type: ChatConversationType.GROUP,
        title: ALL_STAFF_GROUP_TITLE,
        isAllStaff: true,
      },
    });
    const staff = await this.prisma.user.findMany({
      where: { role: { in: CHAT_STAFF_ROLES }, status: UserStatus.ACTIVE },
      select: { id: true },
    });
    const staffIds = staff.map((s) => s.id);
    await this.prisma.$transaction([
      this.prisma.chatParticipant.createMany({
        data: staffIds.map((userId) => ({
          conversationId: ALL_STAFF_GROUP_ID,
          userId,
        })),
        skipDuplicates: true,
      }),
      this.prisma.chatParticipant.deleteMany({
        where: {
          conversationId: ALL_STAFF_GROUP_ID,
          userId: { notIn: staffIds },
        },
      }),
    ]);
  }

  private cleanContent(input: SendChatMessageDTO) {
    const text = input.text?.trim() || null;
    const attachments = this.cleanAttachments(input.attachments);
    if (!text && attachments.length === 0) {
      throw new BadRequestException('Write a message or attach an image');
    }
    const preview = text
      ? text.replace(/\s+/g, ' ').slice(0, 200)
      : attachments.length > 1
        ? `📷 ${attachments.length} photos`
        : '📷 Photo';
    return {
      text,
      attachments,
      attachmentsJson: attachments.length
        ? (attachments as Prisma.InputJsonValue)
        : Prisma.DbNull,
      preview,
    };
  }

  /** Only images uploaded through our own Cloudinary account are accepted. */
  private cleanAttachments(
    attachments: ChatAttachmentDTO[] = [],
  ): ChatAttachment[] {
    return attachments.map((attachment) => {
      if (!attachment.url.startsWith(this.cloudinaryPrefix)) {
        throw new BadRequestException('Upload images through the chat first');
      }
      return {
        url: attachment.url,
        name: attachment.name?.trim().slice(0, 120) || 'image',
      };
    });
  }

  private async pageMessages(
    conversationId: string,
    guest: ChatGuestRef,
    query: Pick<ChatMessagesQueryDTO, 'before' | 'limit'>,
  ) {
    const limit = Math.min(100, Math.max(1, query.limit ?? CHAT_MESSAGE_PAGE));
    let createdBefore: Date | undefined;
    if (query.before) {
      const anchor = await this.prisma.chatMessage.findFirst({
        where: { id: query.before, conversationId },
        select: { createdAt: true },
      });
      createdBefore = anchor?.createdAt;
    }
    const rows = await this.prisma.chatMessage.findMany({
      where: {
        conversationId,
        ...(createdBefore ? { createdAt: { lt: createdBefore } } : {}),
      },
      include: messageInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    return {
      messages: rows
        .slice(0, limit)
        .reverse()
        .map((row) => this.serializeMessage(row, guest)),
      hasMore,
    };
  }

  private supportRooms(conversation: {
    customerId: string | null;
    guestId: string | null;
  }) {
    const rooms: string[] = [CHAT_ROOMS.staff];
    if (conversation.customerId)
      rooms.push(CHAT_ROOMS.user(conversation.customerId));
    if (conversation.guestId)
      rooms.push(CHAT_ROOMS.guest(conversation.guestId));
    return rooms;
  }

  private async threadRooms(conversationId: string) {
    const participants = await this.prisma.chatParticipant.findMany({
      where: { conversationId },
      select: { userId: true },
    });
    return participants.map((p) => CHAT_ROOMS.user(p.userId));
  }

  private publishSupport(
    conversation: SupportRow,
    message: ReturnType<ChatService['serializeMessage']>,
  ) {
    const payload = {
      conversationId: conversation.id,
      conversationType: ChatConversationType.SUPPORT,
      message,
    };
    this.realtime.emit(
      this.supportRooms(conversation),
      CHAT_EVENTS.message,
      payload,
    );
    this.publishSupportConversation(conversation);
  }

  private publishSupportConversation(conversation: SupportRow) {
    this.realtime.emit([CHAT_ROOMS.staff], CHAT_EVENTS.conversation, {
      conversation: this.serializeSupport(conversation, true),
    });
    const ownerRooms = this.supportRooms(conversation).filter(
      (room) => room !== CHAT_ROOMS.staff,
    );
    this.realtime.emit(ownerRooms, CHAT_EVENTS.conversation, {
      conversation: this.serializeSupport(conversation, false),
    });
  }

  private publishThread(thread: ThreadRow) {
    for (const participant of thread.participants) {
      this.realtime.emit(
        [CHAT_ROOMS.user(participant.userId)],
        CHAT_EVENTS.thread,
        { thread: this.serializeThread(thread, participant.userId) },
      );
    }
  }

  serializeMessage(row: MessageRow, guest: ChatGuestRef) {
    const attachments = Array.isArray(row.attachments)
      ? (row.attachments as ChatAttachment[])
      : [];
    const senderId =
      row.senderUserId ??
      (row.senderType === ChatSenderType.GUEST && guest
        ? `guest:${guest.id}`
        : 'system');
    // Guests may add their name later: show the current one on old messages too.
    const guestName =
      row.senderType === ChatSenderType.GUEST && guest
        ? guestDisplayName(guest)
        : null;
    return {
      id: row.id,
      conversationId: row.conversationId,
      senderType: row.senderType,
      senderId,
      senderName: row.senderUser?.name ?? guestName ?? row.senderName,
      senderRole:
        row.senderUser?.role ??
        (row.senderType === ChatSenderType.GUEST ? 'GUEST' : 'SYSTEM'),
      senderAvatar: row.senderUser?.avatarUrl ?? null,
      text: row.text ?? '',
      images: attachments.map((attachment, index) => ({
        id: `${row.id}-${index}`,
        url: attachment.url,
        name: attachment.name,
      })),
      createdAt: row.createdAt.toISOString(),
    };
  }

  private serializeSupport(row: SupportRow, forStaff: boolean) {
    const base = {
      id: row.id,
      type: row.type,
      status: row.status,
      lastMessageAt: row.lastMessageAt.toISOString(),
      lastMessagePreview: row.lastMessagePreview,
      unreadCount: forStaff ? row.staffUnreadCount : row.customerUnreadCount,
      staffLastReadAt: row.staffLastReadAt?.toISOString() ?? null,
      customerLastReadAt: row.customerLastReadAt?.toISOString() ?? null,
      assignedTo: row.assignedTo,
      createdAt: row.createdAt.toISOString(),
    };
    if (!forStaff) return base;

    const contact = row.customer
      ? {
          kind: 'user' as const,
          actorId: row.customer.id,
          id: row.customer.id,
          name: row.customer.name,
          email: row.customer.email,
          phone: row.customer.phone,
          role: row.customer.role,
          avatarUrl: row.customer.avatarUrl,
          since: row.customer.createdAt.toISOString(),
        }
      : row.guest
        ? {
            kind: 'guest' as const,
            actorId: `guest:${row.guest.id}`,
            id: row.guest.id,
            name: guestDisplayName(row.guest),
            email: row.guest.email,
            phone: row.guest.phone,
            role: 'GUEST' as const,
            avatarUrl: null,
            since: row.guest.createdAt.toISOString(),
            lastSeenAt: row.guest.lastSeenAt.toISOString(),
          }
        : null;
    return { ...base, sourcePage: row.sourcePage, contact };
  }

  private serializeThread(row: ThreadRow, viewerId: string) {
    const me = row.participants.find((p) => p.userId === viewerId);
    const others = row.participants.filter((p) => p.userId !== viewerId);
    const title =
      row.type === ChatConversationType.DIRECT
        ? (others[0]?.user.name ?? 'Direct chat')
        : (row.title ?? 'Group');
    return {
      id: row.id,
      type: row.type,
      title,
      isAllStaff: row.isAllStaff,
      createdById: row.createdById,
      lastMessageAt: row.lastMessageAt.toISOString(),
      lastMessagePreview: row.lastMessagePreview,
      unreadCount: me?.unreadCount ?? 0,
      members: row.participants.map((p) => ({
        ...p.user,
        lastReadAt: p.lastReadAt?.toISOString() ?? null,
      })),
      createdAt: row.createdAt.toISOString(),
    };
  }

  private isUniqueViolation(error: unknown) {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }
}
