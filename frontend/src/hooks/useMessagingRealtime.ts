import { useEffect, useRef } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import type { RootState } from '../store/store';
import { messagingApi } from '../api/messaging.api';
import {
  connectMessagingSocket,
  disconnectMessagingSocket,
} from '../services/messagingSocket';
import {
  applyMessageDeleted,
  applyReadReceipt,
  patchConversationFlags,
  pushNotification,
  receiveNewMessage,
  removeConversationFromList,
  resetMessagingState,
  setConnectionStatus,
  setConversations,
  setConversationsError,
  setConversationsLoading,
  setTypingState,
  updateExistingMessage,
  updatePresence,
  upsertConversation,
} from '../store/slices/messagingSlice';
import { useAuth } from './useAuth';

function playNotificationChime() {
  try {
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
    osc.onended = () => {
      ctx.close().catch(() => {});
    };
  } catch {
    // Audio playback may be blocked until user interaction
  }
}

export function useMessagingRealtime() {
  const dispatch = useDispatch();
  const { isAuthenticated, profile } = useAuth();
  const currentUserId = profile?.userId || (profile as any)?.id || null;

  const activeConversationId = useSelector(
    (state: RootState) => state.messaging.activeConversationId,
  );
  const conversations = useSelector(
    (state: RootState) => state.messaging.conversations,
  );
  const soundEnabled = useSelector(
    (state: RootState) => state.messaging.soundEnabled,
  );

  const activeConvRef = useRef(activeConversationId);
  const conversationsRef = useRef(conversations);
  const soundEnabledRef = useRef(soundEnabled);
  const typingTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    activeConvRef.current = activeConversationId;
  }, [activeConversationId]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    if (!isAuthenticated || !currentUserId) {
      disconnectMessagingSocket();
      dispatch(resetMessagingState());
      return;
    }

    let cancelled = false;

    const loadConversations = async () => {
      dispatch(setConversationsLoading(true));
      dispatch(setConversationsError(null));
      try {
        const res = await messagingApi.listConversations();
        if (!cancelled) {
          dispatch(
            setConversations({
              conversations: res.conversations || [],
              totalUnreadCount: res.totalUnreadCount,
            }),
          );
        }
      } catch (err: any) {
        if (!cancelled) {
          dispatch(
            setConversationsError(
              err?.response?.data?.message || 'Failed to load conversations',
            ),
          );
        }
      } finally {
        if (!cancelled) {
          dispatch(setConversationsLoading(false));
        }
      }
    };

    loadConversations();

    dispatch(setConnectionStatus('connecting'));
    const socket = connectMessagingSocket();

    const onConnect = () => {
      dispatch(setConnectionStatus('connected'));
    };

    const onDisconnect = () => {
      dispatch(setConnectionStatus('disconnected'));
    };

    const onReconnectAttempt = () => {
      dispatch(setConnectionStatus('reconnecting'));
    };

    const onReconnect = () => {
      dispatch(setConnectionStatus('connected'));
      // Re-sync conversations after reconnect so no missed messages/unread counts are lost
      loadConversations();
    };

    const onMessageNew = async (payload: { message: any }) => {
      const msg = payload?.message;
      if (!msg) return;

      const exists = conversationsRef.current.some((c) => c.id === msg.conversationId);
      if (!exists) {
        try {
          const conv = await messagingApi.getConversation(msg.conversationId);
          dispatch(upsertConversation(conv));
        } catch {
          // ignore
        }
      }

      dispatch(receiveNewMessage({ message: msg, currentUserId }));

      // If user is actively viewing this conversation (visible & focused) and message is from the other user, mark read
      const isActivelyFocused =
        activeConvRef.current === msg.conversationId &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        (typeof document.hasFocus !== 'function' || document.hasFocus());

      if (isActivelyFocused && msg.senderId !== currentUserId) {
        socket.emit('message:read', {
          conversationId: msg.conversationId,
          messageId: msg.id,
        });
      }
    };

    const onMessageUpdated = (payload: { message: any }) => {
      if (payload?.message) {
        dispatch(updateExistingMessage(payload.message));
      }
    };

    const onMessageDeleted = (payload: {
      id: string;
      conversationId: string;
      scope: 'self' | 'everyone';
      deletedAt?: string | null;
    }) => {
      if (payload?.id && payload?.conversationId) {
        dispatch(applyMessageDeleted(payload));
      }
    };

    const onReadUpdate = (payload: {
      conversationId: string;
      userId: string;
      lastReadAt: string;
    }) => {
      if (payload?.conversationId && payload?.userId) {
        dispatch(
          applyReadReceipt({
            conversationId: payload.conversationId,
            userId: payload.userId,
            lastReadAt: payload.lastReadAt,
            currentUserId,
          }),
        );
      }
    };

    const onPresenceUpdate = (payload: {
      userId: string;
      online: boolean;
      lastSeenAt: string | null;
    }) => {
      if (payload?.userId) {
        dispatch(updatePresence(payload));
      }
    };

    const onTypingUpdate = (payload: {
      conversationId: string;
      userId: string;
      username: string | null;
      isTyping: boolean;
    }) => {
      if (!payload?.conversationId || !payload?.userId) return;
      dispatch(setTypingState(payload));

      const timerKey = `${payload.conversationId}:${payload.userId}`;
      const prevTimer = typingTimersRef.current.get(timerKey);
      if (prevTimer) window.clearTimeout(prevTimer);

      if (payload.isTyping) {
        const nextTimer = window.setTimeout(() => {
          dispatch(
            setTypingState({
              conversationId: payload.conversationId,
              userId: payload.userId,
              username: payload.username,
              isTyping: false,
            }),
          );
          typingTimersRef.current.delete(timerKey);
        }, 5000);
        typingTimersRef.current.set(timerKey, nextTimer);
      } else {
        typingTimersRef.current.delete(timerKey);
      }
    };

    const onNotificationMessage = (payload: any) => {
      if (!payload || !payload.messageId) return;
      // Never notify users about their own messages
      if (payload.sender?.id === currentUserId) return;

      const conv = conversationsRef.current.find(
        (c) => c.id === payload.conversationId,
      );
      // Respect muted conversations
      if (conv?.isMuted) return;

      const isCurrentlyOpen =
        activeConvRef.current === payload.conversationId &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        (typeof document.hasFocus !== 'function' || document.hasFocus());

      if (!isCurrentlyOpen) {
        dispatch(
          pushNotification({
            id: payload.messageId,
            conversationId: payload.conversationId,
            messageId: payload.messageId,
            sender: payload.sender || null,
            messageType: payload.messageType || 'TEXT',
            content: payload.content || '',
            metadata: payload.metadata,
            createdAt: payload.createdAt || new Date().toISOString(),
            read: false,
          }),
        );

        if (soundEnabledRef.current) {
          playNotificationChime();
        }
      }
    };

    const onConversationState = (payload: any) => {
      if (!payload?.conversationId) return;
      if (payload.action === 'archived') {
        dispatch(removeConversationFromList(payload.conversationId));
      } else if (payload.action === 'pinned') {
        dispatch(
          patchConversationFlags({
            conversationId: payload.conversationId,
            isPinned: payload.isPinned,
          }),
        );
      } else if (payload.action === 'muted') {
        dispatch(
          patchConversationFlags({
            conversationId: payload.conversationId,
            isMuted: payload.isMuted,
          }),
        );
      } else if (payload.action === 'unread') {
        dispatch(
          patchConversationFlags({
            conversationId: payload.conversationId,
            markedUnread: payload.markedUnread,
          }),
        );
      } else if (payload.action === 'created') {
        loadConversations();
      }
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.io.on('reconnect_attempt', onReconnectAttempt);
    socket.io.on('reconnect', onReconnect);
    socket.on('message:new', onMessageNew);
    socket.on('message:updated', onMessageUpdated);
    socket.on('message:deleted', onMessageDeleted);
    socket.on('read:update', onReadUpdate);
    socket.on('presence:update', onPresenceUpdate);
    socket.on('typing:update', onTypingUpdate);
    socket.on('notification:message', onNotificationMessage);
    socket.on('conversation:state', onConversationState);

    const heartbeatId = window.setInterval(() => {
      if (socket.connected) {
        socket.emit('presence:heartbeat');
      }
    }, 45_000);

    return () => {
      cancelled = true;
      window.clearInterval(heartbeatId);
      for (const t of typingTimersRef.current.values()) {
        window.clearTimeout(t);
      }
      typingTimersRef.current.clear();

      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.io.off('reconnect_attempt', onReconnectAttempt);
      socket.io.off('reconnect', onReconnect);
      socket.off('message:new', onMessageNew);
      socket.off('message:updated', onMessageUpdated);
      socket.off('message:deleted', onMessageDeleted);
      socket.off('read:update', onReadUpdate);
      socket.off('presence:update', onPresenceUpdate);
      socket.off('typing:update', onTypingUpdate);
      socket.off('notification:message', onNotificationMessage);
      socket.off('conversation:state', onConversationState);
    };
  }, [isAuthenticated, currentUserId, dispatch]);
}
