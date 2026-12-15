import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UploadUrlPolicy } from '../../core/storage/upload-url-policy.service';
import {
  ChatConversationStatus,
  ChatConversationType,
  ChatSenderType,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import type { ChatActor, ChatUserActor } from './chat-identity.service';
import { ChatRealtimeService } from './chat-realtime.service';
import { ChatService, chatActorKey } from './chat.service';

const config = {
  get: (key: string) => (key === 'CLOUDINARY_CLOUD_NAME' ? 'demo' : undefined),
} as unknown as ConfigService;

const staff: ChatUserActor = {
  kind: 'user',
  id: 'staff-1',
  role: UserRole.WORKER,
  name: 'Worker',
  avatarUrl: null,
  isStaff: true,
};
const guest: ChatActor = { kind: 'guest', id: 'guest-1', name: 'Visitor' };

function supportRow(overrides: Record<string, unknown> = {}) {
  const now = new Date('2026-12-14T10:00:00Z');
  return {
    id: 'conv-1',
    type: ChatConversationType.SUPPORT,
    status: ChatConversationStatus.OPEN,
    title: null,
    isAllStaff: false,
    directKey: null,
    customerId: null,
    guestId: 'guest-1',
    assignedToId: null,
    createdById: null,
    sourcePage: '/books',
    lastMessageAt: now,
    lastMessagePreview: 'hello',
    staffUnreadCount: 1,
    staffLastReadAt: null,
    customerUnreadCount: 0,
    customerLastReadAt: now,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    customer: null,
    guest: {
      id: 'guest-1',
      name: null,
      email: 'guest@example.test',
      phone: null,
      lastSeenAt: now,
      createdAt: now,
    },
    assignedTo: null,
    ...overrides,
  };
}

function messageRow() {
  return {
    id: 'msg-1',
    conversationId: 'conv-1',
    senderType: ChatSenderType.GUEST,
    senderUserId: null,
    senderName: 'Visitor',
    text: 'hello',
    attachments: null,
    createdAt: new Date('2026-12-14T10:00:00Z'),
    senderUser: null,
  };
}

function setup(prismaOverrides: Record<string, unknown> = {}) {
  const realtime = new ChatRealtimeService();
  const emit = jest.spyOn(realtime, 'emit');
  const conversationCreate = jest.fn().mockResolvedValue({ id: 'conv-1' });
  const messageCreate = jest.fn().mockResolvedValue(messageRow());
  const prisma = {
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    chatConversation: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: conversationCreate,
      update: jest.fn().mockResolvedValue(supportRow()),
    },
    chatMessage: { create: messageCreate },
    chatGuest: { update: jest.fn().mockResolvedValue({}) },
    ...prismaOverrides,
  } as unknown as PrismaService;
  return {
    service: new ChatService(prisma, realtime, new UploadUrlPolicy(config)),
    conversationCreate,
    messageCreate,
    emit,
  };
}

describe('ChatService', () => {
  it('keeps staff out of the customer support chat', async () => {
    const { service } = setup();
    await expect(
      service.sendSupportMessage(staff, { text: 'hi' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects an empty message', async () => {
    const { service } = setup();
    await expect(
      service.sendSupportMessage(guest, { text: '   ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('only accepts images hosted on our Cloudinary account', async () => {
    const { service } = setup();
    await expect(
      service.sendSupportMessage(guest, {
        attachments: [{ url: 'https://evil.example.test/a.png' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('opens a conversation on a guest first message and notifies staff', async () => {
    const { service, conversationCreate, messageCreate, emit } = setup();
    const result = await service.sendSupportMessage(guest, {
      text: ' hello ',
      attachments: [
        { url: 'https://res.cloudinary.com/demo/image/upload/a.png' },
      ],
    });

    const [[conversationInput]] = conversationCreate.mock.calls as [
      [{ data: { type: ChatConversationType; guestId?: string } }],
    ];
    expect(conversationInput.data.type).toBe(ChatConversationType.SUPPORT);
    expect(conversationInput.data.guestId).toBe('guest-1');
    const [[messageInput]] = messageCreate.mock.calls as [
      [{ data: { text: string; senderType: ChatSenderType } }],
    ];
    expect(messageInput.data.text).toBe('hello');
    expect(messageInput.data.senderType).toBe(ChatSenderType.GUEST);
    expect(result.message.senderId).toBe('guest:guest-1');
    expect(emit).toHaveBeenCalledWith(
      ['staff', 'guest:guest-1'],
      'chat:message',
      expect.objectContaining({ conversationId: 'conv-1' }),
    );
    // The guest view never carries the visitor's own contact block.
    expect(result.conversation).not.toHaveProperty('contact');
  });

  it('labels guests without a name', () => {
    expect(chatActorKey(guest)).toBe('guest:guest-1');
    expect(chatActorKey(staff)).toBe('staff-1');
  });
});
