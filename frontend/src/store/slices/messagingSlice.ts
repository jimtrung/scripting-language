import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type {
  ChatMessage,
  Conversation,
  MessageNotificationItem,
} from '../../types/messaging.types';

const SOUND_PREF_KEY = 'resonance_messaging_sound';

function loadSoundPref(): boolean {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(SOUND_PREF_KEY);
      if (saved === 'false') return false;
      if (saved === 'true') return true;
    }
  } catch {
    // ignore storage errors
  }
  return true;
}

export interface MessagingState {
  conversations: Conversation[];
  conversationsLoading: boolean;
  conversationsError: string | null;
  activeConversationId: string | null;
  messagesByConversation: Record<string, ChatMessage[]>;
  nextCursorByConversation: Record<string, string | null>;
  hasMoreByConversation: Record<string, boolean>;
  typingByConversation: Record<string, { userId: string; username: string | null }[]>;
  presenceByUserId: Record<string, { online: boolean; lastSeenAt: string | null }>;
  totalUnreadCount: number;
  connectionStatus: 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
  soundEnabled: boolean;
  notifications: MessageNotificationItem[];
}

const initialState: MessagingState = {
  conversations: [],
  conversationsLoading: false,
  conversationsError: null,
  activeConversationId: null,
  messagesByConversation: {},
  nextCursorByConversation: {},
  hasMoreByConversation: {},
  typingByConversation: {},
  presenceByUserId: {},
  totalUnreadCount: 0,
  connectionStatus: 'disconnected',
  soundEnabled: loadSoundPref(),
  notifications: [],
};

function sortConversations(list: Conversation[]): Conversation[] {
  return [...list].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    const tA = new Date(a.lastMessageAt || a.updatedAt || a.createdAt || 0).getTime();
    const tB = new Date(b.lastMessageAt || b.updatedAt || b.createdAt || 0).getTime();
    return tB - tA;
  });
}

function recalcTotalUnread(conversations: Conversation[]): number {
  return conversations.reduce(
    (sum, conv) => (conv.isMuted || conv.isArchived ? sum : sum + (conv.unreadCount || 0)),
    0,
  );
}

const messagingSlice = createSlice({
  name: 'messaging',
  initialState,
  reducers: {
    setConnectionStatus: (
      state,
      action: PayloadAction<MessagingState['connectionStatus']>,
    ) => {
      state.connectionStatus = action.payload;
    },
    setConversationsLoading: (state, action: PayloadAction<boolean>) => {
      state.conversationsLoading = action.payload;
    },
    setConversationsError: (state, action: PayloadAction<string | null>) => {
      state.conversationsError = action.payload;
    },
    setConversations: (
      state,
      action: PayloadAction<{ conversations: Conversation[]; totalUnreadCount?: number }>,
    ) => {
      state.conversations = sortConversations(action.payload.conversations);
      state.totalUnreadCount =
        typeof action.payload.totalUnreadCount === 'number'
          ? action.payload.totalUnreadCount
          : recalcTotalUnread(state.conversations);
      for (const conv of state.conversations) {
        if (conv.participant) {
          state.presenceByUserId[conv.participant.id] = {
            online: Boolean(conv.participant.online),
            lastSeenAt: conv.participant.lastSeenAt || null,
          };
        }
      }
    },
    upsertConversation: (state, action: PayloadAction<Conversation>) => {
      const conv = action.payload;
      const idx = state.conversations.findIndex((c) => c.id === conv.id);
      if (idx >= 0) {
        state.conversations[idx] = { ...state.conversations[idx], ...conv };
      } else {
        state.conversations.unshift(conv);
      }
      state.conversations = sortConversations(state.conversations);
      state.totalUnreadCount = recalcTotalUnread(state.conversations);
      if (conv.participant) {
        state.presenceByUserId[conv.participant.id] = {
          online: Boolean(conv.participant.online),
          lastSeenAt: conv.participant.lastSeenAt || null,
        };
      }
    },
    removeConversationFromList: (state, action: PayloadAction<string>) => {
      const id = action.payload;
      state.conversations = state.conversations.filter((c) => c.id !== id);
      if (state.activeConversationId === id) {
        state.activeConversationId = null;
      }
      delete state.messagesByConversation[id];
      state.totalUnreadCount = recalcTotalUnread(state.conversations);
    },
    setActiveConversationId: (state, action: PayloadAction<string | null>) => {
      state.activeConversationId = action.payload;
    },
    setConversationMessages: (
      state,
      action: PayloadAction<{
        conversationId: string;
        messages: ChatMessage[];
        nextCursor: string | null;
        hasMore: boolean;
        prepend?: boolean;
      }>,
    ) => {
      const { conversationId, messages, nextCursor, hasMore, prepend } = action.payload;
      if (prepend) {
        const existing = state.messagesByConversation[conversationId] || [];
        const existingIds = new Set(existing.map((m) => m.id));
        const uniqueOlder = messages.filter((m) => !existingIds.has(m.id));
        state.messagesByConversation[conversationId] = [...uniqueOlder, ...existing];
      } else {
        state.messagesByConversation[conversationId] = messages;
      }
      state.nextCursorByConversation[conversationId] = nextCursor;
      state.hasMoreByConversation[conversationId] = hasMore;
    },
    receiveNewMessage: (
      state,
      action: PayloadAction<{ message: ChatMessage; currentUserId: string | null }>,
    ) => {
      const { message, currentUserId } = action.payload;
      const convId = message.conversationId;
      const existing = state.messagesByConversation[convId] || [];
      if (!existing.some((m) => m.id === message.id)) {
        state.messagesByConversation[convId] = [...existing, message];
      }

      const convIdx = state.conversations.findIndex((c) => c.id === convId);
      if (convIdx >= 0) {
        const conv = state.conversations[convIdx];
        const isFromMe = currentUserId && message.senderId === currentUserId;
        const isViewing = state.activeConversationId === convId;

        let previewText = message.content;
        if (message.messageType === 'TRACK') {
          previewText = `Shared a track: ${(message.metadata as any)?.title || 'Track'}`;
        } else if (message.messageType === 'PLAYLIST') {
          previewText = `Shared a playlist: ${(message.metadata as any)?.name || 'Playlist'}`;
        } else if (message.messageType === 'ARTIST') {
          previewText = `Shared an artist: ${(message.metadata as any)?.name || 'Artist'}`;
        }

        state.conversations[convIdx] = {
          ...conv,
          isArchived: false,
          lastMessage: {
            id: message.id,
            senderId: message.senderId,
            messageType: message.messageType,
            content: message.content,
            previewText,
            isDeleted: message.isDeleted,
            createdAt: message.createdAt,
          },
          lastMessageAt: message.createdAt,
          unreadCount: isFromMe || isViewing ? conv.unreadCount : (conv.unreadCount || 0) + 1,
        };
        state.conversations = sortConversations(state.conversations);
        state.totalUnreadCount = recalcTotalUnread(state.conversations);
      }
    },
    updateExistingMessage: (state, action: PayloadAction<ChatMessage>) => {
      const updated = action.payload;
      const list = state.messagesByConversation[updated.conversationId];
      if (list) {
        const idx = list.findIndex((m) => m.id === updated.id);
        if (idx >= 0) {
          list[idx] = updated;
        }
      }
      const conv = state.conversations.find((c) => c.id === updated.conversationId);
      if (conv && conv.lastMessage?.id === updated.id) {
        conv.lastMessage = {
          ...conv.lastMessage,
          content: updated.content,
          previewText: updated.content,
        };
      }
    },
    applyMessageDeleted: (
      state,
      action: PayloadAction<{
        id: string;
        conversationId: string;
        scope: 'self' | 'everyone';
        deletedAt?: string | null;
      }>,
    ) => {
      const { id, conversationId, scope, deletedAt } = action.payload;
      const list = state.messagesByConversation[conversationId];
      if (list) {
        if (scope === 'self') {
          state.messagesByConversation[conversationId] = list.filter((m) => m.id !== id);
        } else {
          const idx = list.findIndex((m) => m.id === id);
          if (idx >= 0) {
            list[idx] = {
              ...list[idx],
              content: '',
              metadata: {},
              isDeleted: true,
              deletedAt: deletedAt || new Date().toISOString(),
            };
          }
        }
      }
      const conv = state.conversations.find((c) => c.id === conversationId);
      if (conv && conv.lastMessage?.id === id && scope === 'everyone') {
        conv.lastMessage = {
          ...conv.lastMessage,
          content: '',
          previewText: 'Message deleted',
          isDeleted: true,
        };
      }
    },
    applyReadReceipt: (
      state,
      action: PayloadAction<{
        conversationId: string;
        userId: string;
        lastReadAt: string;
        currentUserId: string | null;
      }>,
    ) => {
      const { conversationId, userId, lastReadAt, currentUserId } = action.payload;
      const conv = state.conversations.find((c) => c.id === conversationId);
      if (!conv) return;
      if (currentUserId && userId === currentUserId) {
        conv.lastReadAt = lastReadAt;
        conv.unreadCount = 0;
        conv.markedUnread = false;
        state.notifications = state.notifications.filter(
          (n) => n.conversationId !== conversationId,
        );
      } else {
        conv.otherLastReadAt = lastReadAt;
      }
      state.totalUnreadCount = recalcTotalUnread(state.conversations);
    },
    patchConversationFlags: (
      state,
      action: PayloadAction<{
        conversationId: string;
        isPinned?: boolean;
        isMuted?: boolean;
        markedUnread?: boolean;
      }>,
    ) => {
      const { conversationId, isPinned, isMuted, markedUnread } = action.payload;
      const conv = state.conversations.find((c) => c.id === conversationId);
      if (!conv) return;
      if (typeof isPinned === 'boolean') conv.isPinned = isPinned;
      if (typeof isMuted === 'boolean') conv.isMuted = isMuted;
      if (typeof markedUnread === 'boolean') {
        conv.markedUnread = markedUnread;
        conv.unreadCount = markedUnread ? Math.max(conv.unreadCount, 1) : 0;
      }
      state.conversations = sortConversations(state.conversations);
      state.totalUnreadCount = recalcTotalUnread(state.conversations);
    },
    updatePresence: (
      state,
      action: PayloadAction<{ userId: string; online: boolean; lastSeenAt: string | null }>,
    ) => {
      const { userId, online, lastSeenAt } = action.payload;
      state.presenceByUserId[userId] = { online, lastSeenAt };
      for (const conv of state.conversations) {
        if (conv.participant?.id === userId) {
          conv.participant.online = online;
          conv.participant.lastSeenAt = lastSeenAt;
        }
      }
    },
    setTypingState: (
      state,
      action: PayloadAction<{
        conversationId: string;
        userId: string;
        username: string | null;
        isTyping: boolean;
      }>,
    ) => {
      const { conversationId, userId, username, isTyping } = action.payload;
      const current = state.typingByConversation[conversationId] || [];
      if (isTyping) {
        if (!current.some((u) => u.userId === userId)) {
          state.typingByConversation[conversationId] = [...current, { userId, username }];
        }
      } else {
        state.typingByConversation[conversationId] = current.filter((u) => u.userId !== userId);
      }
    },
    pushNotification: (state, action: PayloadAction<MessageNotificationItem>) => {
      const item = action.payload;
      if (state.notifications.some((n) => n.messageId === item.messageId)) return;
      state.notifications = [item, ...state.notifications].slice(0, 20);
    },
    markNotificationsRead: (state, action: PayloadAction<string | undefined>) => {
      const conversationId = action.payload;
      state.notifications = state.notifications.map((n) =>
        !conversationId || n.conversationId === conversationId ? { ...n, read: true } : n,
      );
    },
    clearConversationNotifications: (state, action: PayloadAction<string>) => {
      const conversationId = action.payload;
      state.notifications = state.notifications.filter(
        (n) => n.conversationId !== conversationId,
      );
    },
    clearNotifications: (state) => {
      state.notifications = [];
    },
    setSoundEnabled: (state, action: PayloadAction<boolean>) => {
      state.soundEnabled = action.payload;
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(SOUND_PREF_KEY, String(action.payload));
        }
      } catch {
        // ignore
      }
    },
    resetMessagingState: () => ({ ...initialState, soundEnabled: loadSoundPref() }),
  },
});

export const {
  setConnectionStatus,
  setConversationsLoading,
  setConversationsError,
  setConversations,
  upsertConversation,
  removeConversationFromList,
  setActiveConversationId,
  setConversationMessages,
  receiveNewMessage,
  updateExistingMessage,
  applyMessageDeleted,
  applyReadReceipt,
  patchConversationFlags,
  updatePresence,
  setTypingState,
  pushNotification,
  markNotificationsRead,
  clearConversationNotifications,
  clearNotifications,
  setSoundEnabled,
  resetMessagingState,
} = messagingSlice.actions;

export default messagingSlice.reducer;
