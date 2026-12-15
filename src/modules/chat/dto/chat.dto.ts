import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ChatConversationStatus } from '@prisma/client';
import { PaginationDTO } from '../../../common/dto/pagenation.dto';
import {
  CHAT_ATTACHMENTS_MAX,
  CHAT_GROUP_MEMBERS_MAX,
  CHAT_MESSAGE_PAGE,
  CHAT_TEXT_MAX,
} from '../chat.constants';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ChatAttachmentDTO {
  // Must point at our own storage; checked again in ChatService.
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: false,
  })
  @MaxLength(500)
  url!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;
}

export class SendChatMessageDTO {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(CHAT_TEXT_MAX)
  text?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CHAT_ATTACHMENTS_MAX)
  @ValidateNested({ each: true })
  @Type(() => ChatAttachmentDTO)
  attachments?: ChatAttachmentDTO[];

  /** Page the visitor was on when they wrote (support chats only). */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  sourcePage?: string;
}

export class ChatMessagesQueryDTO {
  /** Return messages older than this message id (load-more). */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  before?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = CHAT_MESSAGE_PAGE;
}

export class GuestProfileDTO {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @ValidateIf((_, value) => value !== '')
  @IsEmail()
  @MaxLength(160)
  email?: string;

  @IsOptional()
  @Transform(trim)
  @ValidateIf((_, value) => value !== '')
  @Matches(/^\+?[0-9\s-]{6,20}$/, { message: 'phone must be a valid number' })
  phone?: string;
}

export const INBOX_FILTERS = ['all', 'mine', 'unassigned', 'unread'] as const;
export type InboxFilter = (typeof INBOX_FILTERS)[number];

export class ChatInboxQueryDTO extends PaginationDTO {
  @IsOptional()
  @IsIn(['OPEN', 'RESOLVED', 'ALL'])
  status?: ChatConversationStatus | 'ALL' = 'OPEN';

  @IsOptional()
  @IsIn(INBOX_FILTERS)
  filter?: InboxFilter = 'all';
}

export class UpdateSupportConversationDTO {
  @IsOptional()
  @IsEnum(ChatConversationStatus)
  status?: ChatConversationStatus;

  /** Staff user id, or null to unassign. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(40)
  assignedToId?: string | null;
}

export class CreateChatGroupDTO {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  title!: string;

  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(CHAT_GROUP_MEMBERS_MAX)
  @IsString({ each: true })
  memberIds!: string[];
}

export class UpdateChatGroupDTO {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  title?: string;

  /** Full new member list (the caller is always kept). */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(CHAT_GROUP_MEMBERS_MAX)
  @IsString({ each: true })
  memberIds?: string[];
}

export class StartDirectChatDTO {
  @IsString()
  @MaxLength(40)
  userId!: string;
}
