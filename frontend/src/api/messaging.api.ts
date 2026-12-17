import { http } from './http';
import type {
  ChatMessage,
  Conversation,
  MessageMetadata,
  MessageType,
  MessagingStatusResponse,
  MessagingUser,
} from '../types/messaging.types';

export const messagingApi = {
  listConversations: (params?: {
    search?: string;
    includeArchived?: boolean;
  }): Promise<{ conversations: Conversation[]; totalUnreadCount: number }> =>
    http.get('/api/conversations', { params }).then((res) => res.data),

  createOrGetConversation: (payload: {
    targetUserId?: string;
    username?: string;
    artistId?: string;
  }): Promise<Conversation> =>
    http.post('/api/conversations', payload).then((res) => res.data),

  getConversation: (id: string): Promise<Conversation> =>
    http.get(`/api/conversations/${encodeURIComponent(id)}`).then((res) => res.data),

  hideConversation: (id: string): Promise<{ id: string; archived: boolean }> =>
    http.delete(`/api/conversations/${encodeURIComponent(id)}`).then((res) => res.data),

  getMessages: (
    conversationId: string,
    params?: { cursor?: string | null; limit?: number },
  ): Promise<{ messages: ChatMessage[]; nextCursor: string | null; hasMore: boolean }> =>
    http
      .get(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, {
        params: params?.cursor ? { cursor: params.cursor, limit: params.limit } : { limit: params?.limit },
      })
      .then((res) => res.data),

  sendMessage: (
    conversationId: string,
    payload: {
      messageType?: MessageType;
      content?: string;
      metadata?: MessageMetadata;
      replyToMessageId?: string | null;
    },
  ): Promise<ChatMessage> =>
    http
      .post(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, payload)
      .then((res) => res.data),

  editMessage: (messageId: string, content: string): Promise<ChatMessage> =>
    http.patch(`/api/messages/${encodeURIComponent(messageId)}`, { content }).then((res) => res.data),

  deleteMessage: (
    messageId: string,
    scope: 'self' | 'everyone' = 'everyone',
  ): Promise<{ id: string; conversationId: string; scope: string }> =>
    http
      .delete(`/api/messages/${encodeURIComponent(messageId)}`, { params: { scope } })
      .then((res) => res.data),

  markMessageRead: (
    messageId: string,
  ): Promise<{ conversationId: string; userId: string; lastReadAt: string }> =>
    http.post(`/api/messages/${encodeURIComponent(messageId)}/read`).then((res) => res.data),

  markConversationRead: (
    conversationId: string,
    messageId?: string,
  ): Promise<{ conversationId: string; userId: string; lastReadAt: string }> =>
    http
      .post(`/api/conversations/${encodeURIComponent(conversationId)}/read`, {
        messageId,
      })
      .then((res) => res.data),

  togglePin: (conversationId: string, isPinned?: boolean): Promise<{ id: string; isPinned: boolean }> =>
    http
      .post(`/api/conversations/${encodeURIComponent(conversationId)}/pin`, {
        ...(typeof isPinned === 'boolean' ? { isPinned } : {}),
      })
      .then((res) => res.data),

  toggleMute: (conversationId: string, isMuted?: boolean): Promise<{ id: string; isMuted: boolean }> =>
    http
      .post(`/api/conversations/${encodeURIComponent(conversationId)}/mute`, {
        ...(typeof isMuted === 'boolean' ? { isMuted } : {}),
      })
      .then((res) => res.data),

  markUnread: (
    conversationId: string,
    markedUnread = true,
  ): Promise<{ id: string; markedUnread: boolean }> =>
    http
      .post(`/api/conversations/${encodeURIComponent(conversationId)}/unread`, {
        markedUnread,
      })
      .then((res) => res.data),

  getUserMessagingStatus: (userId: string): Promise<MessagingStatusResponse> =>
    http.get(`/api/users/${encodeURIComponent(userId)}/messaging-status`).then((res) => res.data),

  searchUsers: (q: string, limit = 12): Promise<{ users: MessagingUser[] }> =>
    http.get('/api/messaging/users/search', { params: { q, limit } }).then((res) => res.data),
};
