import { Injectable, Dependencies } from '@nestjs/common';
import { Server as SocketIOServer } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { ConversationsService } from './conversations.service';
import { MessagesService } from './messages.service';
import { PresenceService } from './presence.service';
import { extractSocketAuth, createWsRateLimiter } from './messaging.security';
import { getRedisClient } from '../auth/otp-store';
import { logSecurityEvent } from '../security/security-logger';

@Injectable()
@Dependencies(ConversationsService, MessagesService, PresenceService)
export class MessagingGateway {
  constructor(conversationsService, messagesService, presenceService) {
    this.conversationsService = conversationsService;
    this.messagesService = messagesService;
    this.presenceService = presenceService;
    this.io = null;
    this.redisPubClient = null;
    this.redisSubClient = null;
    this.wsMessageLimiter = createWsRateLimiter({
      windowMs: Number.parseInt(process.env.RATE_LIMIT_MSG_WS_WINDOW_MS || '10000', 10) || 10_000,
      max: Number.parseInt(process.env.RATE_LIMIT_MSG_WS_MAX || '20', 10) || 20,
    });
  }

  /**
   * Attach Socket.IO server to the NestJS HTTP server with strict CORS and JWT auth.
   */
  attachToServer(httpServer, allowedOrigins = new Set()) {
    if (this.io || !httpServer) return this.io;

    this.io = new SocketIOServer(httpServer, {
      path: '/socket.io',
      cors: {
        origin: (origin, callback) => {
          if (!origin) return callback(null, true);
          const normalized = origin.replace(/\/$/, '');
          if (allowedOrigins.has(normalized)) {
            return callback(null, true);
          }
          return callback(new Error('Origin not allowed'), false);
        },
        credentials: true,
        methods: ['GET', 'POST'],
      },
      transports: ['websocket', 'polling'],
      pingInterval: 25_000,
      pingTimeout: 20_000,
      maxHttpBufferSize: 1e5, // 100 KB max payload
    });

    this.attachRedisAdapterIfAvailable().catch(() => {});

    // Authenticate every WebSocket connection before allowing any event
    this.io.use((socket, next) => {
      const auth = extractSocketAuth(socket);
      if (!auth || !auth.userId) {
        logSecurityEvent(
          'ws_auth_denied',
          {
            socketId: socket.id,
            ip: socket.handshake?.address || 'unknown',
          },
          'warn',
        );
        return next(new Error('Authentication required'));
      }
      socket.data.user = auth;
      return next();
    });

    this.io.on('connection', (socket) => {
      this.handleConnection(socket).catch((err) => {
        console.warn('[MessagingGateway] Connection handler error:', err?.message || err);
        socket.disconnect(true);
      });
    });

    return this.io;
  }

  async attachRedisAdapterIfAvailable() {
    if (process.env.NODE_ENV === 'test' || !this.io) return;
    try {
      const baseClient = getRedisClient();
      if (!baseClient) return;
      if (baseClient.status === 'wait' || baseClient.status === 'close') {
        await baseClient.connect();
      }
      if (baseClient.status !== 'ready') return;

      const pubClient = baseClient.duplicate();
      const subClient = baseClient.duplicate();
      pubClient.on('error', () => {});
      subClient.on('error', () => {});
      await Promise.all([pubClient.connect(), subClient.connect()]);

      this.io.adapter(createAdapter(pubClient, subClient));
      this.redisPubClient = pubClient;
      this.redisSubClient = subClient;
      console.log('[MessagingGateway] Redis pub/sub adapter attached');
    } catch {
      // Gracefully stay on default in-memory adapter
    }
  }

  async onApplicationShutdown() {
    try {
      if (this.io) {
        this.io.close();
        this.io = null;
      }
      if (this.redisPubClient) {
        await this.redisPubClient.quit().catch(() => {});
        this.redisPubClient = null;
      }
      if (this.redisSubClient) {
        await this.redisSubClient.quit().catch(() => {});
        this.redisSubClient = null;
      }
    } catch {
      // Ignore shutdown cleanup errors
    }
  }

  userRoom(userId) {
    return `user:${userId}`;
  }

  conversationRoom(conversationId) {
    return `conv:${conversationId}`;
  }

  async handleConnection(socket) {
    const userId = socket.data?.user?.userId;
    if (!userId) {
      socket.disconnect(true);
      return;
    }

    // Join personal room for multi-tab / multi-device sync & notifications
    socket.join(this.userRoom(userId));

    const { becameOnline } = await this.presenceService.registerConnection(userId, socket.id);
    if (becameOnline) {
      await this.broadcastPresenceToPeers(userId, true, null);
    }

    socket.on('presence:heartbeat', () => {
      this.presenceService.refreshHeartbeat(userId).catch(() => {});
    });

    socket.on('conversation:join', async (payload, ack) => {
      try {
        const conversationId = payload?.conversationId;
        await this.conversationsService.assertMembership(userId, conversationId);
        socket.join(this.conversationRoom(conversationId));
        if (typeof ack === 'function') ack({ ok: true, conversationId });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: err?.message || 'Unable to join conversation' });
        }
      }
    });

    socket.on('conversation:leave', (payload, ack) => {
      const conversationId = payload?.conversationId;
      if (conversationId) {
        socket.leave(this.conversationRoom(conversationId));
      }
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('message:send', async (payload, ack) => {
      try {
        const limitCheck = this.wsMessageLimiter.consume(userId);
        if (!limitCheck.allowed) {
          if (typeof ack === 'function') {
            ack({
              ok: false,
              code: 'RATE_LIMITED',
              error: 'You are sending messages too quickly. Please slow down.',
              retryAfterSec: limitCheck.retryAfterSec,
            });
          }
          return;
        }

        const conversationId = payload?.conversationId;
        const { message, participantUserIds } = await this.messagesService.sendMessage(
          userId,
          conversationId,
          payload,
        );

        await this.emitMessageCreated(message, participantUserIds);

        if (typeof ack === 'function') {
          ack({ ok: true, message });
        }
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: err?.message || 'Failed to send message' });
        }
      }
    });

    socket.on('message:edit', async (payload, ack) => {
      try {
        const { message, participantUserIds } = await this.messagesService.editMessage(
          userId,
          payload?.messageId,
          { content: payload?.content },
        );
        this.emitMessageUpdated(message, participantUserIds);
        if (typeof ack === 'function') ack({ ok: true, message });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: err?.message || 'Failed to edit message' });
        }
      }
    });

    socket.on('message:delete', async (payload, ack) => {
      try {
        const result = await this.messagesService.deleteMessage(
          userId,
          payload?.messageId,
          { scope: payload?.scope || 'everyone' },
        );
        this.emitMessageDeleted(result);
        if (typeof ack === 'function') ack({ ok: true, result });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: err?.message || 'Failed to delete message' });
        }
      }
    });

    socket.on('typing:start', async (payload) => {
      try {
        const conversationId = payload?.conversationId;
        await this.conversationsService.assertMembership(userId, conversationId);
        const participantIds =
          await this.conversationsService.getParticipantUserIds(conversationId);
        for (const pid of participantIds) {
          if (pid === userId) continue;
          this.io.to(this.userRoom(pid)).emit('typing:update', {
            conversationId,
            userId,
            username: socket.data.user.username || null,
            isTyping: true,
          });
        }
      } catch {
        // Ignore unauthorized typing events
      }
    });

    socket.on('typing:stop', async (payload) => {
      try {
        const conversationId = payload?.conversationId;
        await this.conversationsService.assertMembership(userId, conversationId);
        const participantIds =
          await this.conversationsService.getParticipantUserIds(conversationId);
        for (const pid of participantIds) {
          if (pid === userId) continue;
          this.io.to(this.userRoom(pid)).emit('typing:update', {
            conversationId,
            userId,
            username: socket.data.user.username || null,
            isTyping: false,
          });
        }
      } catch {
        // Ignore
      }
    });

    socket.on('message:read', async (payload, ack) => {
      try {
        let receipt;
        let participantUserIds;
        if (payload?.messageId) {
          const res = await this.messagesService.markMessageRead(userId, payload.messageId);
          receipt = res;
          participantUserIds = res.participantUserIds;
        } else if (payload?.conversationId) {
          receipt = await this.conversationsService.markConversationRead(
            userId,
            payload.conversationId,
          );
          participantUserIds = await this.conversationsService.getParticipantUserIds(
            payload.conversationId,
          );
        } else {
          throw new Error('conversationId or messageId is required');
        }

        this.emitReadReceipt(receipt, participantUserIds);
        if (typeof ack === 'function') ack({ ok: true, receipt });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: err?.message || 'Failed to mark as read' });
        }
      }
    });

    socket.on('disconnect', async () => {
      try {
        const { becameOffline, lastSeenAt } = await this.presenceService.unregisterConnection(
          userId,
          socket.id,
        );
        if (becameOffline) {
          await this.broadcastPresenceToPeers(userId, false, lastSeenAt);
        }
      } catch {
        // Ignore disconnect errors
      }
    });
  }

  /**
   * Broadcast online/offline status ONLY to users who share a conversation with userId.
   */
  async broadcastPresenceToPeers(userId, online, lastSeenAt) {
    if (!this.io) return;
    const peerIds = await this.conversationsService.getPeerUserIds(userId);
    const event = { userId, online, lastSeenAt };
    for (const peerId of peerIds) {
      this.io.to(this.userRoom(peerId)).emit('presence:update', event);
    }
  }

  /**
   * Emit new message + real-time notification + conversation update to all participants' devices.
   */
  async emitMessageCreated(message, participantUserIds = []) {
    if (!this.io || !message) return;

    for (const pid of participantUserIds) {
      this.io.to(this.userRoom(pid)).emit('message:new', { message });
      this.io.to(this.userRoom(pid)).emit('conversation:updated', {
        conversationId: message.conversationId,
        lastMessage: {
          id: message.id,
          senderId: message.senderId,
          messageType: message.messageType,
          content: message.content,
          createdAt: message.createdAt,
        },
        lastMessageAt: message.createdAt,
      });

      // Notify recipients only (never notify sender about their own message)
      if (pid !== message.senderId) {
        this.io.to(this.userRoom(pid)).emit('notification:message', {
          conversationId: message.conversationId,
          messageId: message.id,
          sender: message.sender,
          messageType: message.messageType,
          content: message.content,
          metadata: message.metadata,
          createdAt: message.createdAt,
        });
      }
    }
  }

  emitMessageUpdated(message, participantUserIds = []) {
    if (!this.io || !message) return;
    for (const pid of participantUserIds) {
      this.io.to(this.userRoom(pid)).emit('message:updated', { message });
    }
  }

  emitMessageDeleted(result) {
    if (!this.io || !result) return;
    const targets = result.participantUserIds || [];
    for (const pid of targets) {
      this.io.to(this.userRoom(pid)).emit('message:deleted', {
        id: result.id,
        conversationId: result.conversationId,
        scope: result.scope,
        deletedAt: result.deletedAt || null,
        deletedForUserId: result.deletedForUserId || null,
      });
    }
  }

  emitReadReceipt(receipt, participantUserIds = []) {
    if (!this.io || !receipt) return;
    for (const pid of participantUserIds) {
      this.io.to(this.userRoom(pid)).emit('read:update', {
        conversationId: receipt.conversationId,
        userId: receipt.userId,
        lastReadAt: receipt.lastReadAt,
        lastReadMessageId: receipt.lastReadMessageId || null,
      });
    }
  }

  emitConversationStateSync(userId, payload) {
    if (!this.io || !userId) return;
    this.io.to(this.userRoom(userId)).emit('conversation:state', payload);
  }
}
