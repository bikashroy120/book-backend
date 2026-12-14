import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import { CHAT_GROUP_ADMIN_ROLES, CHAT_STAFF_ROLES } from './chat.constants';
import { ChatIdentityService } from './chat-identity.service';
import { ChatService } from './chat.service';
import {
  ChatInboxQueryDTO,
  ChatMessagesQueryDTO,
  CreateChatGroupDTO,
  SendChatMessageDTO,
  StartDirectChatDTO,
  UpdateChatGroupDTO,
  UpdateSupportConversationDTO,
} from './dto/chat.dto';

/** Support inbox + staff-only group and direct chats. Customers never reach these. */
@Roles(...CHAT_STAFF_ROLES)
@Controller('chat')
export class ChatStaffController {
  constructor(
    private readonly chat: ChatService,
    private readonly identity: ChatIdentityService,
  ) {}

  @Get('summary')
  async summary(@CurrentUser() user: AuthUser) {
    return this.chat.summary(await this.staff(user));
  }

  @Get('inbox')
  async inbox(
    @CurrentUser() user: AuthUser,
    @Query() query: ChatInboxQueryDTO,
  ) {
    return this.chat.inbox(await this.staff(user), query);
  }

  @Get('inbox/:id')
  inboxConversation(@Param('id') id: string) {
    return this.chat.getSupportForStaff(id);
  }

  @Patch('inbox/:id')
  async updateInboxConversation(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() input: UpdateSupportConversationDTO,
  ) {
    return this.chat.updateSupport(await this.staff(user), id, input);
  }

  @Get('team')
  async team(@CurrentUser() user: AuthUser) {
    return this.chat.team(await this.staff(user));
  }

  @Get('threads')
  async threads(@CurrentUser() user: AuthUser) {
    return this.chat.threads(await this.staff(user));
  }

  @Roles(...CHAT_GROUP_ADMIN_ROLES)
  @Post('groups')
  async createGroup(
    @CurrentUser() user: AuthUser,
    @Body() input: CreateChatGroupDTO,
  ) {
    return this.chat.createGroup(await this.staff(user), input);
  }

  @Roles(...CHAT_GROUP_ADMIN_ROLES)
  @Patch('groups/:id')
  async updateGroup(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() input: UpdateChatGroupDTO,
  ) {
    return this.chat.updateGroup(await this.staff(user), id, input);
  }

  @Roles(...CHAT_GROUP_ADMIN_ROLES)
  @Delete('groups/:id')
  deleteGroup(@Param('id') id: string) {
    return this.chat.deleteGroup(id);
  }

  @Post('direct')
  async startDirect(
    @CurrentUser() user: AuthUser,
    @Body() input: StartDirectChatDTO,
  ) {
    return this.chat.startDirect(await this.staff(user), input.userId);
  }

  @Get('conversations/:id/messages')
  async messages(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query() query: ChatMessagesQueryDTO,
  ) {
    return this.chat.listMessages(await this.staff(user), id, query);
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('conversations/:id/messages')
  async send(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() input: SendChatMessageDTO,
  ) {
    return this.chat.sendMessage(await this.staff(user), id, input);
  }

  @HttpCode(200)
  @Post('conversations/:id/read')
  async read(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.chat.markRead(await this.staff(user), id);
  }

  /** Fresh name/role/status from the database (the JWT may be minutes old). */
  private staff(user: AuthUser) {
    return this.identity.userActor(user.id);
  }
}
