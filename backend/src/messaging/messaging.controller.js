import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Patch,
  Delete,
  Req,
  Param,
  Query,
  Body,
} from '@nestjs/common';
import { requireAuth } from '../auth/jwt-auth.guard';
import { ConversationsService } from './conversations.service';
import { MessagesService } from './messages.service';
import { MessagingGateway } from './messaging.gateway';

@Controller('api')
@Dependencies(ConversationsService, MessagesService, MessagingGateway)
export class MessagingController {
  constructor(conversationsService, messagesService, messagingGateway) {
    this.conversationsService = conversationsService;
    this.messagesService = messagesService;
    this.messagingGateway = messagingGateway;
  }

  @Get('conversations')
  @Bind(Req(), Query())
  async listConversations(req, query) {
    const { userId } = requireAuth(req);
    return this.conversationsService.listConversations(userId, {
      search: query?.search || '',
      includeArchived: query?.includeArchived === 'true',
    });
  }

  @Post('conversations')
  @Bind(Req(), Body())
  async createOrGetConversation(req, body) {
    const { userId } = requireAuth(req);
    const conversation = await this.conversationsService.createOrGetConversation(
      userId,
      body || {},
    );
    this.messagingGateway.emitConversationStateSync(userId, {
      action: 'created',
      conversationId: conversation.id,
    });
    return conversation;
  }

  @Get('conversations/:id')
  @Bind(Req(), Param('id'))
  async getConversation(req, id) {
    const { userId } = requireAuth(req);
    return this.conversationsService.getConversation(userId, id);
  }

  @Delete('conversations/:id')
  @Bind(Req(), Param('id'))
  async hideConversation(req, id) {
    const { userId } = requireAuth(req);
    const result = await this.conversationsService.hideConversation(userId, id);
    this.messagingGateway.emitConversationStateSync(userId, {
      action: 'archived',
      conversationId: id,
    });
    return result;
  }

  @Get('conversations/:id/messages')
  @Bind(Req(), Param('id'), Query())
  async getMessages(req, id, query) {
    const { userId } = requireAuth(req);
    return this.messagesService.getMessages(userId, id, {
      cursor: query?.cursor || null,
      limit: query?.limit,
    });
  }

  @Post('conversations/:id/messages')
  @Bind(Req(), Param('id'), Body())
  async sendMessage(req, id, body) {
    const { userId } = requireAuth(req);
    const { message, participantUserIds } = await this.messagesService.sendMessage(
      userId,
      id,
      body || {},
    );
    await this.messagingGateway.emitMessageCreated(message, participantUserIds);
    return message;
  }

  @Patch('messages/:id')
  @Bind(Req(), Param('id'), Body())
  async editMessage(req, id, body) {
    const { userId } = requireAuth(req);
    const { message, participantUserIds } = await this.messagesService.editMessage(
      userId,
      id,
      body || {},
    );
    this.messagingGateway.emitMessageUpdated(message, participantUserIds);
    return message;
  }

  @Delete('messages/:id')
  @Bind(Req(), Param('id'), Query(), Body())
  async deleteMessage(req, id, query, body) {
    const { userId } = requireAuth(req);
    const scope = query?.scope || body?.scope || 'everyone';
    const result = await this.messagesService.deleteMessage(userId, id, { scope });
    this.messagingGateway.emitMessageDeleted(result);
    return result;
  }

  @Post('messages/:id/read')
  @Bind(Req(), Param('id'))
  async markMessageRead(req, id) {
    const { userId } = requireAuth(req);
    const result = await this.messagesService.markMessageRead(userId, id);
    this.messagingGateway.emitReadReceipt(result, result.participantUserIds);
    return {
      conversationId: result.conversationId,
      userId: result.userId,
      lastReadAt: result.lastReadAt,
      lastReadMessageId: result.lastReadMessageId,
    };
  }

  @Post('conversations/:id/read')
  @Bind(Req(), Param('id'), Body())
  async markConversationRead(req, id, body) {
    const { userId } = requireAuth(req);
    const receipt = await this.conversationsService.markConversationRead(
      userId,
      id,
      body?.messageId || null,
    );
    const participantUserIds = await this.conversationsService.getParticipantUserIds(id);
    this.messagingGateway.emitReadReceipt(receipt, participantUserIds);
    return receipt;
  }

  @Post('conversations/:id/pin')
  @Bind(Req(), Param('id'), Body())
  async togglePin(req, id, body) {
    const { userId } = requireAuth(req);
    const result = await this.conversationsService.togglePin(
      userId,
      id,
      typeof body?.isPinned === 'boolean' ? body.isPinned : undefined,
    );
    this.messagingGateway.emitConversationStateSync(userId, {
      action: 'pinned',
      conversationId: id,
      isPinned: result.isPinned,
    });
    return result;
  }

  @Post('conversations/:id/mute')
  @Bind(Req(), Param('id'), Body())
  async toggleMute(req, id, body) {
    const { userId } = requireAuth(req);
    const result = await this.conversationsService.toggleMute(
      userId,
      id,
      typeof body?.isMuted === 'boolean' ? body.isMuted : undefined,
    );
    this.messagingGateway.emitConversationStateSync(userId, {
      action: 'muted',
      conversationId: id,
      isMuted: result.isMuted,
    });
    return result;
  }

  @Post('conversations/:id/unread')
  @Bind(Req(), Param('id'), Body())
  async markUnread(req, id, body) {
    const { userId } = requireAuth(req);
    const result = await this.conversationsService.markUnread(
      userId,
      id,
      typeof body?.markedUnread === 'boolean' ? body.markedUnread : true,
    );
    this.messagingGateway.emitConversationStateSync(userId, {
      action: 'unread',
      conversationId: id,
      markedUnread: result.markedUnread,
    });
    return result;
  }

  @Get('users/:id/messaging-status')
  @Bind(Req(), Param('id'))
  async getMessagingStatus(req, id) {
    const { userId } = requireAuth(req);
    return this.conversationsService.getMessagingStatus(userId, id);
  }

  @Get('messaging/users/search')
  @Bind(Req(), Query())
  async searchUsers(req, query) {
    const { userId } = requireAuth(req);
    return this.conversationsService.searchUsersForMessaging(
      userId,
      query?.q || '',
      query?.limit,
    );
  }
}
