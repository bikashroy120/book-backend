import { Module } from '@nestjs/common';
import { UploadModule } from '../../core/storage/upload.module';
import { ChatGateway } from './chat.gateway';
import { ChatIdentityService } from './chat-identity.service';
import { ChatPublicController } from './chat-public.controller';
import { ChatRealtimeService } from './chat-realtime.service';
import { ChatStaffController } from './chat-staff.controller';
import { ChatService } from './chat.service';

@Module({
  imports: [UploadModule],
  controllers: [ChatPublicController, ChatStaffController],
  providers: [
    ChatIdentityService,
    ChatRealtimeService,
    ChatService,
    ChatGateway,
  ],
})
export class ChatModule {}
