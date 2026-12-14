import { UserRole } from '@prisma/client';
import { ADMIN_ROLES } from '../../common/constants/roles';

/** Roles that answer support chats and take part in staff group / direct chats. */
export const CHAT_STAFF_ROLES: UserRole[] = [
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN,
  UserRole.MODERATOR,
  UserRole.WORKER,
];

/** Roles that may create, rename, re-member or delete staff groups. */
export const CHAT_GROUP_ADMIN_ROLES: UserRole[] = [...ADMIN_ROLES];

export const isChatStaffRole = (role: UserRole) =>
  CHAT_STAFF_ROLES.includes(role);

/** Header a guest browser sends with its secret chat token. */
export const CHAT_GUEST_HEADER = 'x-chat-guest-token';

export const CHAT_TEXT_MAX = 2000;
export const CHAT_ATTACHMENTS_MAX = 4;
export const CHAT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const CHAT_MESSAGE_PAGE = 50;
export const CHAT_GROUP_MEMBERS_MAX = 200;
export const ALL_STAFF_GROUP_TITLE = 'সকল স্টাফ';

/** Guests that never sent a message are removed after this many days. */
export const CHAT_IDLE_GUEST_DAYS = 7;

export const CHAT_EVENTS = {
  message: 'chat:message',
  conversation: 'chat:conversation',
  read: 'chat:read',
  typing: 'chat:typing',
  presence: 'chat:presence',
  thread: 'chat:thread',
  threadRemoved: 'chat:thread-removed',
} as const;

export const CHAT_ROOMS = {
  staff: 'staff',
  user: (id: string) => `user:${id}`,
  guest: (id: string) => `guest:${id}`,
};
