import { Module } from '@nestjs/common';
import { PresenceService } from './presence.service';
import { ConversationsService } from './conversations.service';
import { MessagesService } from './messages.service';
import { MessagingGateway } from './messaging.gateway';
import { MessagingController } from './messaging.controller';

@Module({
  controllers: [MessagingController],
  providers: [
    PresenceService,
    ConversationsService,
    MessagesService,
    MessagingGateway,
  ],
  exports: [
    PresenceService,
    ConversationsService,
    MessagesService,
    MessagingGateway,
  ],
})
export class MessagingModule {}
