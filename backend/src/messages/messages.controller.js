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
import jwt from 'jsonwebtoken';
import { MessagesService } from './messages.service';

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';

function extractUserId(request) {
  const authHeader = request?.headers?.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return 'u-1';
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    return decoded.sub;
  } catch {
    return 'u-1';
  }
}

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
    const userId = extractUserId(req);
    return this.messagesService.getConversations(userId);
  }

  /**
   * GET /messages/:otherUserId
   */
  @Get(':otherUserId')
  @Bind(Param('otherUserId'), Req())
  async getChatHistory(otherUserId, req) {
    const userId = extractUserId(req);
    return this.messagesService.getChatHistory(userId, otherUserId);
  }

  /**
   * POST /messages/:otherUserId
   */
  @Post(':otherUserId')
  @Bind(Param('otherUserId'), Body(), Req())
  @HttpCode(HttpStatus.CREATED)
  async sendMessage(otherUserId, body, req) {
    const userId = extractUserId(req);
    const content = (body && body.content) || '';
    return this.messagesService.sendMessage(userId, otherUserId, content);
  }
}
