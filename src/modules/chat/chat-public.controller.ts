import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import multer from 'multer';
import { extname } from 'node:path';
import { Public } from '../../common/decorators/public.decorator';
import {
  FILE_STORAGE,
  type FileStorage,
} from '../../core/storage/file-storage';
import { CHAT_GUEST_HEADER, CHAT_IMAGE_MAX_BYTES } from './chat.constants';
import { ChatIdentityService } from './chat-identity.service';
import { ChatService } from './chat.service';
import {
  ChatMessagesQueryDTO,
  GuestProfileDTO,
  SendChatMessageDTO,
} from './dto/chat.dto';

const chatImageTypes: Record<string, readonly string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
};

/**
 * Support chat for website visitors. Works for signed-in customers/authors
 * (Bearer token) and for guests (x-chat-guest-token), so nobody has to sign up
 * before asking a question.
 */
@Public()
@Controller('chat')
export class ChatPublicController {
  constructor(
    private readonly chat: ChatService,
    private readonly identity: ChatIdentityService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  /** A new anonymous visitor; the browser keeps the returned guestToken. */
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('guest/session')
  createGuestSession(@Body() input: GuestProfileDTO) {
    return this.identity.createGuest(input);
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('support')
  async mySupport(@Req() request: Request) {
    return this.chat.getMySupport(await this.actor(request));
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('support/messages')
  async mySupportMessages(
    @Req() request: Request,
    @Query() query: ChatMessagesQueryDTO,
  ) {
    return this.chat.listMySupportMessages(await this.actor(request), query);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('support/messages')
  async sendSupportMessage(
    @Req() request: Request,
    @Body() input: SendChatMessageDTO,
  ) {
    return this.chat.sendSupportMessage(await this.actor(request), input);
  }

  @HttpCode(200)
  @Post('support/read')
  async markSupportRead(@Req() request: Request) {
    return this.chat.markMySupportRead(await this.actor(request));
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Patch('support/profile')
  async updateGuestProfile(
    @Req() request: Request,
    @Body() input: GuestProfileDTO,
  ) {
    return this.chat.updateGuestProfile(await this.actor(request), input);
  }

  /** Image for a chat message (guests, customers and staff). */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('uploads')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: multer.memoryStorage(),
      limits: { files: 1, fields: 0, parts: 1, fileSize: CHAT_IMAGE_MAX_BYTES },
      fileFilter: (_request, file, callback) => {
        const allowed = chatImageTypes[file.mimetype];
        const extension = extname(file.originalname).toLowerCase();
        callback(null, Boolean(allowed?.includes(extension)));
      },
    }),
  )
  async uploadImage(
    @Req() request: Request,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    await this.actor(request);
    if (!file) {
      throw new BadRequestException('Send a JPG, PNG or WebP image up to 5 MB');
    }
    const uploaded = await this.storage.upload(
      file.buffer,
      file.originalname,
      file.mimetype,
    );
    return { url: uploaded.url, name: file.originalname.slice(0, 120) };
  }

  private actor(request: Request) {
    const guestHeader = request.headers[CHAT_GUEST_HEADER];
    return this.identity.require({
      authorization: request.headers.authorization,
      guestToken: Array.isArray(guestHeader) ? guestHeader[0] : guestHeader,
    });
  }
}
