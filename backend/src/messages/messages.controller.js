import {
  Controller,
  Dependencies,
  Bind,
  Get,
  Post,
  Param,
  Body,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { MessagesService } from './messages.service';
import { requireAuth } from '../auth/jwt-auth.guard';

@Controller('messages')
@Dependencies(MessagesService)
export class MessagesController {
  constructor(messagesService) {
    this.messagesService = messagesService;
  }

  /**
   * GET /messages/conversations
   */
  @Get('conversations')
  @Bind(Req())
  async getConversations(req) {
    const { userId } = requireAuth(req);
    return this.messagesService.getConversations(userId);
  }

  /**
   * GET /messages/:otherUserId
   */
  @Get(':otherUserId')
  @Bind(Param('otherUserId'), Req())
  async getChatHistory(otherUserId, req) {
    const { userId } = requireAuth(req);
    return this.messagesService.getChatHistory(userId, otherUserId);
  }

  /**
   * POST /messages/:otherUserId
   */
  @Post(':otherUserId')
  @Bind(Param('otherUserId'), Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async sendMessage(otherUserId, body, req) {
    const { userId } = requireAuth(req);
    const content = (body && body.content) || '';
    return this.messagesService.sendMessage(userId, otherUserId, content);
  }
}
