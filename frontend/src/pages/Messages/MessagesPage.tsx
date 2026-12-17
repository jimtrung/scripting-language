import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import type { RootState } from '../../store/store';
import { messagingApi } from '../../api/messaging.api';
import { getMessagingSocket } from '../../services/messagingSocket';
import {
  applyMessageDeleted,
  applyReadReceipt,
  clearConversationNotifications,
  markNotificationsRead,
  patchConversationFlags,
  receiveNewMessage,
  removeConversationFromList,
  setActiveConversationId,
  setConversationMessages,
  setConversations,
  setConversationsError,
  setConversationsLoading,
  setSoundEnabled,
  updateExistingMessage,
  upsertConversation,
} from '../../store/slices/messagingSlice';
import { useAuth } from '../../hooks/useAuth';
import { Icon } from '../../components/Icons/Icons';
import Button from '../../components/Shared/Button';
import Modal from '../../components/Shared/Modal';
import CachedImage from '../../components/Shared/CachedImage';
import { getCoverUrl } from '../../utils/urlUtil';
import { fallbackArtwork } from '../../utils/artwork';
import type {
  ChatMessage,
  Conversation,
  MessageMetadata,
  MessageType,
} from '../../types/messaging.types';
import MusicAttachmentCard from './MusicAttachmentCard';
import ShareMusicModal from './ShareMusicModal';
import NewConversationModal from './NewConversationModal';
import styles from './MessagesPage.module.css';

function formatMessageTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatRelativeTime(iso: string | null | undefined, isVi = false): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffMs = Date.now() - d.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return isVi ? 'vừa xong' : 'now';
  if (diffMin < 60) return isVi ? `${diffMin} phút` : `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return isVi ? `${diffHr} giờ` : `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return isVi ? `${diffDay} ngày` : `${diffDay}d`;
  return d.toLocaleDateString(isVi ? 'vi-VN' : 'en-US', { month: 'short', day: 'numeric' });
}

function formatDateHeading(iso: string, isVi = false): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return isVi ? 'Hôm nay' : 'Today';
  if (d.toDateString() === yesterday.toDateString()) return isVi ? 'Hôm qua' : 'Yesterday';
  return d.toLocaleDateString(isVi ? 'vi-VN' : 'en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

const MessagesPage: React.FC = () => {
  const { i18n } = useTranslation();
  const isVi = i18n.language?.startsWith('vi');
  const { conversationId: routeConversationId } = useParams<{ conversationId?: string }>();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const { profile } = useAuth();
  const currentUserId = profile?.userId || (profile as any)?.id || null;

  const {
    conversations,
    conversationsLoading,
    conversationsError,
    activeConversationId,
    messagesByConversation,
    nextCursorByConversation,
    hasMoreByConversation,
    typingByConversation,
    presenceByUserId,
    totalUnreadCount,
    connectionStatus,
    soundEnabled,
  } = useSelector((state: RootState) => state.messaging);

  const [searchQuery, setSearchQuery] = useState('');
  const [composerText, setComposerText] = useState('');
  const [sending, setSending] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ChatMessage | null>(null);
  const [hideConvConfirm, setHideConvConfirm] = useState<Conversation | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [convMenuOpen, setConvMenuOpen] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const isTypingRef = useRef(false);
  const prevMsgCountRef = useRef(0);

  // Sync URL param -> activeConversationId
  useEffect(() => {
    if (routeConversationId) {
      dispatch(setActiveConversationId(routeConversationId));
      dispatch(markNotificationsRead(routeConversationId));
    } else {
      dispatch(setActiveConversationId(null));
    }
    return () => {
      dispatch(setActiveConversationId(null));
    };
  }, [routeConversationId, dispatch]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) || null,
    [conversations, activeConversationId],
  );

  // If URL specifies a conversation not yet in list, fetch it directly
  useEffect(() => {
    if (!routeConversationId) return;
    const exists = conversations.some((c) => c.id === routeConversationId);
    if (!exists) {
      messagingApi
        .getConversation(routeConversationId)
        .then((conv) => dispatch(upsertConversation(conv)))
        .catch(() => {});
    }
  }, [routeConversationId, conversations, dispatch]);

  const activeMessages = activeConversationId
    ? messagesByConversation[activeConversationId] || []
    : [];
  const nextCursor = activeConversationId
    ? nextCursorByConversation[activeConversationId] || null
    : null;
  const hasMore = activeConversationId
    ? Boolean(hasMoreByConversation[activeConversationId])
    : false;
  const typingUsers = activeConversationId
    ? (typingByConversation[activeConversationId] || []).filter(
        (u) => u.userId !== currentUserId,
      )
    : [];

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => {
      const name = (c.participant?.name || '').toLowerCase();
      const username = (c.participant?.username || '').toLowerCase();
      return name.includes(q) || username.includes(q);
    });
  }, [conversations, searchQuery]);

  const reloadConversations = useCallback(async () => {
    dispatch(setConversationsLoading(true));
    dispatch(setConversationsError(null));
    try {
      const res = await messagingApi.listConversations();
      dispatch(
        setConversations({
          conversations: res.conversations || [],
          totalUnreadCount: res.totalUnreadCount,
        }),
      );
    } catch (err: any) {
      dispatch(
        setConversationsError(
          err?.response?.data?.message || 'Failed to load conversations',
        ),
      );
    } finally {
      dispatch(setConversationsLoading(false));
    }
  }, [dispatch]);

  // Load initial messages & mark read when active conversation changes
  const loadActiveMessages = useCallback(
    async (convId: string) => {
      setMessagesLoading(true);
      setChatError(null);
      try {
        const res = await messagingApi.getMessages(convId, { limit: 30 });
        dispatch(
          setConversationMessages({
            conversationId: convId,
            messages: res.messages || [],
            nextCursor: res.nextCursor,
            hasMore: res.hasMore,
          }),
        );

        const lastMsg = res.messages?.[res.messages.length - 1];
        const receipt = await messagingApi.markConversationRead(convId, lastMsg?.id);
        dispatch(
          applyReadReceipt({
            conversationId: convId,
            userId: receipt.userId,
            lastReadAt: receipt.lastReadAt,
            currentUserId,
          }),
        );
      } catch (err: any) {
        setChatError(
          err?.response?.data?.message || 'Unable to load messages for this conversation.',
        );
      } finally {
        setMessagesLoading(false);
      }
    },
    [dispatch, currentUserId],
  );

  useEffect(() => {
    if (!activeConversationId) return;
    setReplyingTo(null);
    setEditingMessage(null);
    setConvMenuOpen(false);
    dispatch(clearConversationNotifications(activeConversationId));
    loadActiveMessages(activeConversationId);

    const socket = getMessagingSocket();
    if (socket.connected) {
      socket.emit('conversation:join', { conversationId: activeConversationId });
    }
    return () => {
      if (socket.connected) {
        socket.emit('conversation:leave', { conversationId: activeConversationId });
        if (isTypingRef.current) {
          socket.emit('typing:stop', { conversationId: activeConversationId });
          isTypingRef.current = false;
        }
      }
    };
  }, [activeConversationId, loadActiveMessages, dispatch]);

  // Auto-clear notifications and mark active conversation read when user alt-tabs back or focuses window
  useEffect(() => {
    if (!activeConversationId) return;

    const clearAndMarkRead = () => {
      if (document.visibilityState !== 'visible') return;
      dispatch(clearConversationNotifications(activeConversationId));
      const lastMsg = activeMessages[activeMessages.length - 1];
      const socket = getMessagingSocket();
      if (socket.connected) {
        socket.emit('message:read', {
          conversationId: activeConversationId,
          messageId: lastMsg?.id,
        });
      }
      messagingApi
        .markConversationRead(activeConversationId, lastMsg?.id)
        .then((receipt) => {
          dispatch(
            applyReadReceipt({
              conversationId: activeConversationId,
              userId: receipt.userId,
              lastReadAt: receipt.lastReadAt,
              currentUserId,
            }),
          );
        })
        .catch(() => {});
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        clearAndMarkRead();
      }
    };

    window.addEventListener('focus', clearAndMarkRead);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('focus', clearAndMarkRead);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [activeConversationId, activeMessages, currentUserId, dispatch]);

  // Auto-scroll to bottom when new messages arrive (not when prepending older history)
  useEffect(() => {
    if (activeMessages.length > prevMsgCountRef.current && !loadingOlder) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
    prevMsgCountRef.current = activeMessages.length;
  }, [activeMessages.length, loadingOlder]);

  const handleLoadOlder = async () => {
    if (!activeConversationId || !nextCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = await messagingApi.getMessages(activeConversationId, {
        cursor: nextCursor,
        limit: 30,
      });
      dispatch(
        setConversationMessages({
          conversationId: activeConversationId,
          messages: res.messages || [],
          nextCursor: res.nextCursor,
          hasMore: res.hasMore,
          prepend: true,
        }),
      );
    } catch {
      setChatError('Failed to load older messages.');
    } finally {
      setLoadingOlder(false);
    }
  };

  const emitTypingSignal = (typing: boolean) => {
    if (!activeConversationId) return;
    const socket = getMessagingSocket();
    if (!socket.connected) return;
    if (typing && !isTypingRef.current) {
      isTypingRef.current = true;
      socket.emit('typing:start', { conversationId: activeConversationId });
    } else if (!typing && isTypingRef.current) {
      isTypingRef.current = false;
      socket.emit('typing:stop', { conversationId: activeConversationId });
    }
  };

  const handleComposerChange = (value: string) => {
    setComposerText(value);
    if (value.trim().length > 0 && !editingMessage) {
      emitTypingSignal(true);
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = window.setTimeout(() => {
        emitTypingSignal(false);
      }, 2200);
    } else {
      emitTypingSignal(false);
    }
  };

  const handleSendText = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeConversationId || sending) return;
    const trimmed = composerText.trim();
    if (!trimmed) return;

    setSending(true);
    setChatError(null);
    emitTypingSignal(false);

    try {
      if (editingMessage) {
        const updated = await messagingApi.editMessage(editingMessage.id, trimmed);
        dispatch(updateExistingMessage(updated));
        setEditingMessage(null);
        setComposerText('');
      } else {
        const created = await messagingApi.sendMessage(activeConversationId, {
          messageType: 'TEXT',
          content: trimmed,
          replyToMessageId: replyingTo?.id || null,
        });
        dispatch(receiveNewMessage({ message: created, currentUserId }));
        setComposerText('');
        setReplyingTo(null);
      }
      textareaRef.current?.focus();
    } catch (err: any) {
      setChatError(err?.response?.data?.message || 'Failed to send message. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const handleShareMusic = async (payload: {
    messageType: MessageType;
    metadata: MessageMetadata;
    content: string;
  }) => {
    if (!activeConversationId) return;
    const created = await messagingApi.sendMessage(activeConversationId, {
      messageType: payload.messageType,
      metadata: payload.metadata,
      content: payload.content,
      replyToMessageId: replyingTo?.id || null,
    });
    dispatch(receiveNewMessage({ message: created, currentUserId }));
    setReplyingTo(null);
  };

  const handleStartNewConversation = async (targetUserId: string) => {
    const conv = await messagingApi.createOrGetConversation({ targetUserId });
    dispatch(upsertConversation(conv));
    navigate(`/messages/${conv.id}`);
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    const textToCopy =
      msg.content ||
      (msg.messageType === 'TRACK'
        ? (msg.metadata as any)?.title || ''
        : msg.messageType === 'PLAYLIST'
          ? (msg.metadata as any)?.name || ''
          : (msg.metadata as any)?.name || '');
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === msg.id ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleBeginEdit = (msg: ChatMessage) => {
    setReplyingTo(null);
    setEditingMessage(msg);
    setComposerText(msg.content);
    textareaRef.current?.focus();
  };

  const handleConfirmDelete = async (scope: 'self' | 'everyone') => {
    if (!deleteTarget) return;
    try {
      await messagingApi.deleteMessage(deleteTarget.id, scope);
      dispatch(
        applyMessageDeleted({
          id: deleteTarget.id,
          conversationId: deleteTarget.conversationId,
          scope,
          deletedAt: new Date().toISOString(),
        }),
      );
      setDeleteTarget(null);
    } catch (err: any) {
      setChatError(err?.response?.data?.message || 'Could not delete message.');
      setDeleteTarget(null);
    }
  };

  const handleTogglePin = async (conv: Conversation) => {
    try {
      const res = await messagingApi.togglePin(conv.id, !conv.isPinned);
      dispatch(patchConversationFlags({ conversationId: conv.id, isPinned: res.isPinned }));
      setConvMenuOpen(false);
    } catch {
      setChatError('Failed to update pin status.');
    }
  };

  const handleToggleMute = async (conv: Conversation) => {
    try {
      const res = await messagingApi.toggleMute(conv.id, !conv.isMuted);
      dispatch(patchConversationFlags({ conversationId: conv.id, isMuted: res.isMuted }));
      setConvMenuOpen(false);
    } catch {
      setChatError('Failed to update mute status.');
    }
  };

  const handleMarkUnread = async (conv: Conversation) => {
    try {
      const res = await messagingApi.markUnread(conv.id, true);
      dispatch(
        patchConversationFlags({
          conversationId: conv.id,
          markedUnread: res.markedUnread,
        }),
      );
      setConvMenuOpen(false);
      if (activeConversationId === conv.id) {
        navigate('/messages');
      }
    } catch {
      setChatError('Failed to mark conversation as unread.');
    }
  };

  const handleHideConversation = async () => {
    if (!hideConvConfirm) return;
    const id = hideConvConfirm.id;
    try {
      await messagingApi.hideConversation(id);
      dispatch(removeConversationFromList(id));
      setHideConvConfirm(null);
      setConvMenuOpen(false);
      if (activeConversationId === id) {
        navigate('/messages');
      }
    } catch {
      setChatError('Failed to hide conversation.');
      setHideConvConfirm(null);
    }
  };

  const activeParticipant = activeConversation?.participant || null;
  const activePresence = activeParticipant
    ? presenceByUserId[activeParticipant.id] || {
        online: activeParticipant.online,
        lastSeenAt: activeParticipant.lastSeenAt,
      }
    : null;

  return (
    <div
      className={`${styles.shell} ${activeConversationId ? styles.mobileChatOpen : ''}`}
      data-testid="messages-page"
    >
      {/* Left Sidebar: Conversation List */}
      <section className={styles.sidebarPane} aria-label={isVi ? 'Cuộc trò chuyện' : 'Conversations'}>
        <header className={styles.sidebarHeader}>
          <div className={styles.sidebarTitleGroup}>
            <span className={styles.overline}>{isVi ? 'TRỰC TIẾP' : 'DIRECT'}</span>
            <div className={styles.titleRow}>
              <h1 className={styles.pageTitle}>{isVi ? 'Tin nhắn' : 'Messages'}</h1>
              {totalUnreadCount > 0 && (
                <span className={styles.totalUnreadPill} aria-label={`${totalUnreadCount} unread`}>
                  {totalUnreadCount}
                </span>
              )}
            </div>
          </div>

          <div className={styles.sidebarActions}>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => dispatch(setSoundEnabled(!soundEnabled))}
              aria-label={
                soundEnabled
                  ? isVi ? 'Tắt âm thông báo' : 'Mute notification sound'
                  : isVi ? 'Bật âm thông báo' : 'Enable notification sound'
              }
              aria-pressed={soundEnabled}
              title={soundEnabled ? (isVi ? 'Đang bật âm' : 'Sound on') : (isVi ? 'Đang tắt âm' : 'Sound off')}
            >
              <Icon name={soundEnabled ? 'Bell' : 'BellOff'} size={18} />
            </button>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
              onClick={() => setShowNewChatModal(true)}
              aria-label={isVi ? 'Tin nhắn mới' : 'New message'}
              title={isVi ? 'Tin nhắn mới' : 'New message'}
            >
              <Icon name="Plus" size={18} />
            </button>
          </div>
        </header>

        <div className={styles.searchWrap}>
          <Icon name="Search" size={16} className={styles.searchIcon} />
          <input
            type="search"
            className={styles.searchInput}
            placeholder={isVi ? 'Tìm theo tên đăng nhập...' : 'Search by username...'}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label={isVi ? 'Tìm cuộc trò chuyện theo tên đăng nhập' : 'Search conversations by username'}
          />
          {searchQuery && (
            <button
              type="button"
              className={styles.clearSearchBtn}
              onClick={() => setSearchQuery('')}
              aria-label={isVi ? 'Xóa tìm kiếm' : 'Clear search'}
            >
              <Icon name="Close" size={14} />
            </button>
          )}
        </div>

        {connectionStatus === 'reconnecting' && (
          <div className={styles.connectionBanner} role="status">
            {isVi ? 'Đang kết nối lại hệ thống tin nhắn trực tiếp…' : 'Reconnecting to live messaging…'}
          </div>
        )}

        <div className={styles.conversationList} role="list">
          {conversationsLoading && conversations.length === 0 ? (
            <div className={styles.skeletonList} aria-busy="true" aria-label={isVi ? 'Đang tải cuộc trò chuyện' : 'Loading conversations'}>
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className={styles.skeletonRow}>
                  <div className={styles.skeletonAvatar} />
                  <div className={styles.skeletonLines}>
                    <div className={styles.skeletonLineShort} />
                    <div className={styles.skeletonLineLong} />
                  </div>
                </div>
              ))}
            </div>
          ) : conversationsError ? (
            <div className={styles.emptyInbox}>
              <Icon name="AlertTriangle" size={32} />
              <p>{conversationsError}</p>
              <Button size="sm" onClick={reloadConversations}>
                {isVi ? 'Thử lại' : 'Retry'}
              </Button>
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className={styles.emptyInbox}>
              <Icon name="Message" size={36} />
              <h2>
                {searchQuery
                  ? isVi ? 'Không có cuộc trò chuyện phù hợp' : 'No matching conversations'
                  : isVi ? 'Chưa có tin nhắn nào' : 'No messages yet'}
              </h2>
              <p>
                {searchQuery
                  ? isVi ? 'Thử tên đăng nhập khác hoặc bắt đầu cuộc trò chuyện mới.' : 'Try a different username or start a new chat.'
                  : isVi ? 'Nhắn tin với người nghe và nghệ sĩ, chia sẻ bài hát ngay trong cuộc trò chuyện.' : 'Message listeners and artists, and share tracks right in chat.'}
              </p>
              <Button size="sm" onClick={() => setShowNewChatModal(true)}>
                <Icon name="Plus" size={16} />
                {isVi ? 'Bắt đầu cuộc trò chuyện' : 'Start a conversation'}
              </Button>
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const p = conv.participant;
              const isSelected = conv.id === activeConversationId;
              const isOnline = p ? Boolean(presenceByUserId[p.id]?.online ?? p.online) : false;

              return (
                <div
                  key={conv.id}
                  role="listitem"
                  className={`${styles.convItemWrap} ${isSelected ? styles.convItemSelected : ''}`}
                >
                  <button
                    type="button"
                    className={styles.convItem}
                    onClick={() => navigate(`/messages/${conv.id}`)}
                    aria-current={isSelected ? 'true' : undefined}
                  >
                    <div className={styles.avatarWrap}>
                      {p?.avatarUrl ? (
                        <CachedImage
                          src={getCoverUrl(p.avatarUrl)}
                          fallbackSrc={fallbackArtwork(p.id)}
                          alt={p.name}
                          fallbackIcon="User"
                          iconSize={20}
                          width={44}
                          height={44}
                          sizes="44px"
                        />
                      ) : (
                        <span className={styles.avatarInitial}>
                          {(p?.name || p?.username || '?').charAt(0).toUpperCase()}
                        </span>
                      )}
                      {isOnline && <span className={styles.onlineDot} aria-label="Online" />}
                    </div>

                    <div className={styles.convBody}>
                      <div className={styles.convTopLine}>
                        <span className={styles.convName}>
                          {p?.name || p?.username || (isVi ? 'Người dùng ẩn danh' : 'Unknown user')}
                        </span>
                        <span className={styles.convTime}>
                          {formatRelativeTime(conv.lastMessageAt, isVi)}
                        </span>
                      </div>

                      <div className={styles.convBottomLine}>
                        <span
                          className={`${styles.convPreview} ${
                            conv.unreadCount > 0 ? styles.convPreviewUnread : ''
                          }`}
                        >
                          {conv.lastMessage?.senderId === currentUserId ? (isVi ? 'Bạn: ' : 'You: ') : ''}
                          {conv.lastMessage?.previewText ||
                            conv.lastMessage?.content ||
                            (isVi ? 'Bắt đầu cuộc trò chuyện' : 'Start the conversation')}
                        </span>

                        <span className={styles.convIndicators}>
                          {conv.isPinned && (
                            <Icon name="Pin" size={13} className={styles.pinIcon} />
                          )}
                          {conv.isMuted && (
                            <Icon name="BellOff" size={13} className={styles.muteIcon} />
                          )}
                          {conv.unreadCount > 0 && (
                            <span
                              className={`${styles.unreadBadge} ${
                                conv.isMuted ? styles.unreadBadgeMuted : ''
                              }`}
                            >
                              {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                            </span>
                          )}
                        </span>
                      </div>
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Main Chat Panel */}
      <section className={styles.chatPane} aria-label="Active conversation">
        {!activeConversationId ? (
          <div className={styles.emptyChatState}>
            <div className={styles.emptyChatIcon}>
              <Icon name="Message" size={40} />
            </div>
            <p className={styles.overline}>RESONANCE DIRECT</p>
            <h2>{isVi ? 'Chọn một cuộc trò chuyện' : 'Select a conversation'}</h2>
            <p className={styles.emptyChatSub}>
              {isVi
                ? 'Gửi tin nhắn trực tiếp, chia sẻ bài hát phát ngay trên trình phát hoặc trao đổi danh sách phát với bạn bè và nghệ sĩ.'
                : 'Send direct messages, share tracks straight to the player, or swap playlists with friends and artists.'}
            </p>
            <Button onClick={() => setShowNewChatModal(true)}>
              <Icon name="Plus" size={16} />
              {isVi ? 'Tin nhắn mới' : 'New Message'}
            </Button>
          </div>
        ) : (
          <>
            {/* Chat Header */}
            <header className={styles.chatHeader}>
              <div className={styles.chatHeaderLeft}>
                <button
                  type="button"
                  className={styles.mobileBackBtn}
                  onClick={() => navigate('/messages')}
                  aria-label="Back to conversations"
                >
                  <Icon name="ChevronLeft" size={22} />
                </button>

                <Link
                  to={activeParticipant ? `/profile/${activeParticipant.username}` : '/messages'}
                  className={styles.chatUserLink}
                >
                  <div className={styles.avatarWrapSmall}>
                    {activeParticipant?.avatarUrl ? (
                      <CachedImage
                        src={getCoverUrl(activeParticipant.avatarUrl)}
                        fallbackSrc={fallbackArtwork(activeParticipant.id)}
                        alt={activeParticipant.name}
                        fallbackIcon="User"
                        iconSize={18}
                        width={40}
                        height={40}
                        sizes="40px"
                      />
                    ) : (
                      <span className={styles.avatarInitialSmall}>
                        {(activeParticipant?.name || activeParticipant?.username || '?')
                          .charAt(0)
                          .toUpperCase()}
                      </span>
                    )}
                    {activePresence?.online && (
                      <span className={styles.onlineDotSmall} aria-label="Online" />
                    )}
                  </div>

                  <div className={styles.chatUserMeta}>
                    <div className={styles.chatUserNameRow}>
                      <h2 className={styles.chatUserName}>
                        {activeParticipant?.name || activeParticipant?.username || 'Conversation'}
                      </h2>
                      {activeParticipant?.role === 'artist' && (
                        <span className={styles.roleTag}>ARTIST</span>
                      )}
                    </div>
                    <p className={styles.chatUserStatus}>
                      {activePresence?.online ? (
                        <span className={styles.statusOnline}>
                          {isVi ? 'Đang hoạt động' : 'Online'}
                        </span>
                      ) : activePresence?.lastSeenAt ? (
                        isVi
                          ? `Hoạt động ${formatRelativeTime(activePresence.lastSeenAt, true)} trước`
                          : `Last seen ${formatRelativeTime(activePresence.lastSeenAt, false)}`
                      ) : activeParticipant?.username ? (
                        `@${activeParticipant.username}`
                      ) : (
                        isVi ? 'Ngoại tuyến' : 'Offline'
                      )}
                    </p>
                  </div>
                </Link>
              </div>

              {activeConversation && (
                <div className={styles.chatHeaderActions}>
                  <button
                    type="button"
                    className={`${styles.iconBtn} ${
                      activeConversation.isPinned ? styles.iconBtnActive : ''
                    }`}
                    onClick={() => handleTogglePin(activeConversation)}
                    aria-label={activeConversation.isPinned ? 'Unpin conversation' : 'Pin conversation'}
                    aria-pressed={activeConversation.isPinned}
                    title={activeConversation.isPinned ? 'Unpin' : 'Pin'}
                  >
                    <Icon name="Pin" size={17} />
                  </button>

                  <button
                    type="button"
                    className={`${styles.iconBtn} ${
                      activeConversation.isMuted ? styles.iconBtnActive : ''
                    }`}
                    onClick={() => handleToggleMute(activeConversation)}
                    aria-label={activeConversation.isMuted ? 'Unmute conversation' : 'Mute conversation'}
                    aria-pressed={activeConversation.isMuted}
                    title={activeConversation.isMuted ? 'Unmute' : 'Mute'}
                  >
                    <Icon name={activeConversation.isMuted ? 'BellOff' : 'Bell'} size={17} />
                  </button>

                  <div className={styles.dropdownWrap}>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => setConvMenuOpen((o) => !o)}
                      aria-label="More conversation actions"
                      aria-expanded={convMenuOpen}
                    >
                      <Icon name="MoreHorizontal" size={18} />
                    </button>

                    {convMenuOpen && (
                      <div className={styles.dropdownMenu} role="menu">
                        {activeParticipant?.username && (
                          <Link
                            to={`/profile/${activeParticipant.username}`}
                            className={styles.dropdownItem}
                            role="menuitem"
                            onClick={() => setConvMenuOpen(false)}
                          >
                            <Icon name="User" size={15} />
                            {isVi ? 'Xem hồ sơ' : 'View profile'}
                          </Link>
                        )}
                        <button
                          type="button"
                          className={styles.dropdownItem}
                          role="menuitem"
                          onClick={() => handleMarkUnread(activeConversation)}
                        >
                          <Icon name="Mail" size={15} />
                          {isVi ? 'Đánh dấu chưa đọc' : 'Mark as unread'}
                        </button>
                        <button
                          type="button"
                          className={`${styles.dropdownItem} ${styles.dropdownItemDanger}`}
                          role="menuitem"
                          onClick={() => {
                            setConvMenuOpen(false);
                            setHideConvConfirm(activeConversation);
                          }}
                        >
                          <Icon name="Trash" size={15} />
                          {isVi ? 'Xóa cuộc trò chuyện' : 'Delete conversation'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </header>

            {chatError && (
              <div className={styles.errorBanner} role="alert">
                <span>{chatError}</span>
                <button
                  type="button"
                  className={styles.retryLink}
                  onClick={() => loadActiveMessages(activeConversationId)}
                >
                  Retry
                </button>
              </div>
            )}

            {/* Message History */}
            <div className={styles.messagesScroll} role="log" aria-live="polite">
              {hasMore && (
                <div className={styles.loadOlderWrap}>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleLoadOlder}
                    disabled={loadingOlder}
                  >
                    {loadingOlder
                      ? isVi ? 'Đang tải…' : 'Loading…'
                      : isVi ? 'Tải tin nhắn cũ hơn' : 'Load older messages'}
                  </Button>
                </div>
              )}

              {messagesLoading && activeMessages.length === 0 ? (
                <div className={styles.skeletonMessages} aria-busy="true">
                  <div className={styles.skeletonBubbleLeft} />
                  <div className={styles.skeletonBubbleRight} />
                  <div className={styles.skeletonBubbleLeft} />
                </div>
              ) : activeMessages.length === 0 ? (
                <div className={styles.emptyConversation}>
                  <Icon name="Music" size={32} />
                  <p>
                    {isVi
                      ? 'Gửi lời chào hoặc chia sẻ một bài hát để bắt đầu cuộc trò chuyện.'
                      : 'Say hello or share a track to get the conversation started.'}
                  </p>
                </div>
              ) : (
                activeMessages.map((msg, idx) => {
                  const isOwn = Boolean(currentUserId && msg.senderId === currentUserId);
                  const prev = idx > 0 ? activeMessages[idx - 1] : null;
                  const next = idx < activeMessages.length - 1 ? activeMessages[idx + 1] : null;
                  const showDateSep =
                    !prev ||
                    new Date(prev.createdAt).toDateString() !==
                      new Date(msg.createdAt).toDateString();
                  const isGroupedWithPrev =
                    Boolean(prev) &&
                    !showDateSep &&
                    prev!.senderId === msg.senderId;
                  const isLastInGroup =
                    !next ||
                    next.senderId !== msg.senderId ||
                    new Date(next.createdAt).toDateString() !==
                      new Date(msg.createdAt).toDateString();

                  const isReadByOther =
                    isOwn &&
                    activeConversation?.otherLastReadAt &&
                    new Date(activeConversation.otherLastReadAt).getTime() >=
                      new Date(msg.createdAt).getTime();

                  return (
                    <React.Fragment key={msg.id}>
                      {showDateSep && (
                        <div className={styles.dateSeparator}>
                          <span>{formatDateHeading(msg.createdAt, isVi)}</span>
                        </div>
                      )}

                      <div
                        className={`${styles.messageRow} ${
                          isOwn ? styles.messageRowOwn : styles.messageRowPeer
                        } ${isGroupedWithPrev ? styles.messageRowGrouped : ''}`}
                      >
                        {!isOwn &&
                          (isLastInGroup ? (
                            <div className={styles.msgAvatar}>
                              {msg.sender?.avatarUrl ? (
                                <CachedImage
                                  src={getCoverUrl(msg.sender.avatarUrl)}
                                  fallbackSrc={fallbackArtwork(msg.senderId)}
                                  alt={msg.sender.name}
                                  fallbackIcon="User"
                                  iconSize={14}
                                  width={30}
                                  height={30}
                                  sizes="30px"
                                />
                              ) : (
                                <span className={styles.avatarInitialTiny}>
                                  {(msg.sender?.name || msg.sender?.username || '?')
                                    .charAt(0)
                                    .toUpperCase()}
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className={styles.msgAvatarSpacer} aria-hidden="true" />
                          ))}

                        <div className={styles.messageColumn}>
                          {!isOwn && !isGroupedWithPrev && (
                            <span className={styles.msgSenderName}>
                              {msg.sender?.name || msg.sender?.username}
                            </span>
                          )}

                          <div
                            className={`${styles.bubbleActionRow} ${
                              isOwn ? styles.bubbleActionRowOwn : ''
                            }`}
                          >
                            <div
                              className={`${styles.bubble} ${
                                isOwn ? styles.bubbleOwn : styles.bubblePeer
                              } ${msg.isDeleted ? styles.bubbleDeleted : ''}`}
                            >
                              {msg.replyTo && !msg.isDeleted && (
                                <div className={styles.replyQuote}>
                                  <span className={styles.replyQuoteAuthor}>
                                    {msg.replyTo.sender?.name || msg.replyTo.sender?.username || 'Message'}
                                  </span>
                                  <span className={styles.replyQuoteText}>
                                    {msg.replyTo.isDeleted
                                      ? 'Message deleted'
                                      : msg.replyTo.content || `Shared ${msg.replyTo.messageType.toLowerCase()}`}
                                  </span>
                                </div>
                              )}

                              {msg.isDeleted ? (
                                <p className={styles.deletedText}>
                                  {isVi ? 'Tin nhắn này đã bị xóa.' : 'This message was deleted.'}
                                </p>
                              ) : (
                                <>
                                  {msg.messageType !== 'TEXT' && (
                                    <MusicAttachmentCard
                                      messageType={msg.messageType}
                                      metadata={msg.metadata}
                                      isOwn={isOwn}
                                    />
                                  )}
                                  {msg.content && <p className={styles.messageText}>{msg.content}</p>}
                                </>
                              )}

                              <div className={styles.bubbleFooter}>
                                {msg.isEdited && !msg.isDeleted && (
                                  <span className={styles.editedTag}>
                                    {isVi ? 'đã chỉnh sửa' : 'edited'}
                                  </span>
                                )}
                                <time className={styles.timestamp} dateTime={msg.createdAt}>
                                  {formatMessageTime(msg.createdAt)}
                                </time>
                                {isOwn && !msg.isDeleted && (
                                  <span
                                    className={`${styles.readTick} ${
                                      isReadByOther ? styles.readTickSeen : ''
                                    }`}
                                    aria-label={isReadByOther ? 'Read' : 'Delivered'}
                                    title={isReadByOther ? 'Read' : 'Delivered'}
                                  >
                                    <Icon name={isReadByOther ? 'CheckCheck' : 'Check'} size={14} />
                                  </span>
                                )}
                              </div>
                            </div>

                            {!msg.isDeleted && (
                              <div
                                className={`${styles.messageActions} ${
                                  isOwn ? styles.messageActionsOwn : ''
                                }`}
                              >
                                <button
                                  type="button"
                                  className={styles.msgActionBtn}
                                  onClick={() => {
                                    setEditingMessage(null);
                                    setReplyingTo(msg);
                                    textareaRef.current?.focus();
                                  }}
                                  aria-label="Reply to message"
                                  title={isVi ? 'Trả lời' : 'Reply'}
                                >
                                  <Icon name="Reply" size={14} />
                                </button>
                                <button
                                  type="button"
                                  className={styles.msgActionBtn}
                                  onClick={() => handleCopyMessage(msg)}
                                  aria-label="Copy message"
                                  title={
                                    copiedId === msg.id
                                      ? isVi ? 'Đã sao chép' : 'Copied'
                                      : isVi ? 'Sao chép' : 'Copy'
                                  }
                                >
                                  <Icon name={copiedId === msg.id ? 'Check' : 'Copy'} size={14} />
                                </button>
                                {isOwn && msg.messageType === 'TEXT' && (
                                  <button
                                    type="button"
                                    className={styles.msgActionBtn}
                                    onClick={() => handleBeginEdit(msg)}
                                    aria-label="Edit message"
                                    title={isVi ? 'Chỉnh sửa' : 'Edit'}
                                  >
                                    <Icon name="Edit" size={14} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className={`${styles.msgActionBtn} ${styles.msgActionDanger}`}
                                  onClick={() => setDeleteTarget(msg)}
                                  aria-label="Delete message"
                                  title={isVi ? 'Xóa' : 'Delete'}
                                >
                                  <Icon name="Trash" size={14} />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })
              )}

              {typingUsers.length > 0 && (
                <div className={styles.typingIndicator} role="status" aria-live="polite">
                  <span className={styles.typingDots} aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                  <span>
                    {typingUsers.map((u) => u.username || (isVi ? 'Ai đó' : 'Someone')).join(', ')}{' '}
                    {isVi ? 'đang nhập…' : 'is typing…'}
                  </span>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Reply / Edit Context Bar */}
            {(replyingTo || editingMessage) && (
              <div className={styles.contextBar}>
                <div className={styles.contextBarInfo}>
                  <span className={styles.contextBarLabel}>
                    {editingMessage
                      ? isVi ? 'Đang chỉnh sửa tin nhắn' : 'Editing message'
                      : isVi
                        ? `Đang trả lời ${replyingTo?.sender?.name || replyingTo?.sender?.username || 'tin nhắn'}`
                        : `Replying to ${replyingTo?.sender?.name || replyingTo?.sender?.username || 'message'}`}
                  </span>
                  <span className={styles.contextBarPreview}>
                    {editingMessage
                      ? editingMessage.content
                      : replyingTo?.content || `Shared ${replyingTo?.messageType.toLowerCase()}`}
                  </span>
                </div>
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => {
                    setReplyingTo(null);
                    setEditingMessage(null);
                    if (editingMessage) setComposerText('');
                  }}
                  aria-label="Cancel"
                >
                  <Icon name="Close" size={16} />
                </button>
              </div>
            )}

            {/* Message Composer */}
            <form className={styles.composer} onSubmit={handleSendText}>
              <button
                type="button"
                className={styles.shareMusicBtn}
                onClick={() => setShowShareModal(true)}
                aria-label="Share a song, playlist, or artist"
                title="Share music"
                disabled={Boolean(editingMessage)}
              >
                <Icon name="Music" size={19} />
              </button>

              <textarea
                ref={textareaRef}
                className={styles.composerInput}
                rows={1}
                maxLength={2000}
                placeholder={
                  editingMessage
                    ? isVi ? 'Chỉnh sửa tin nhắn…' : 'Edit your message…'
                    : isVi ? 'Nhập tin nhắn…' : 'Write a message…'
                }
                value={composerText}
                onChange={(e) => handleComposerChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSendText();
                  } else if (e.key === 'Escape' && (editingMessage || replyingTo)) {
                    setEditingMessage(null);
                    setReplyingTo(null);
                    if (editingMessage) setComposerText('');
                  }
                }}
                aria-label="Message input"
              />

              <button
                type="submit"
                className={styles.sendBtn}
                disabled={sending || composerText.trim().length === 0}
                aria-label={editingMessage ? 'Save edit' : 'Send message'}
              >
                <Icon name={editingMessage ? 'Check' : 'Send'} size={18} />
              </button>
            </form>
          </>
        )}
      </section>

      {/* Modals */}
      <ShareMusicModal
        isOpen={showShareModal}
        onClose={() => setShowShareModal(false)}
        onShare={handleShareMusic}
      />

      <NewConversationModal
        isOpen={showNewChatModal}
        onClose={() => setShowNewChatModal(false)}
        onStartConversation={handleStartNewConversation}
      />

      {/* Delete Message Modal */}
      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={isVi ? 'Xóa tin nhắn' : 'Delete message'}
      >
        <div className={styles.deleteModalBody}>
          <p>{isVi ? 'Chọn cách bạn muốn xóa tin nhắn này.' : 'Choose how you want to remove this message.'}</p>
          <div className={styles.deleteModalActions}>
            <Button variant="outline" onClick={() => handleConfirmDelete('self')}>
              {isVi ? 'Xóa ở phía tôi' : 'Delete for me'}
            </Button>
            {deleteTarget?.senderId === currentUserId && (
              <Button variant="danger" onClick={() => handleConfirmDelete('everyone')}>
                {isVi ? 'Xóa với mọi người' : 'Delete for everyone'}
              </Button>
            )}
          </div>
        </div>
      </Modal>

      {/* Hide/Delete Conversation Modal */}
      <Modal
        isOpen={Boolean(hideConvConfirm)}
        onClose={() => setHideConvConfirm(null)}
        title={isVi ? 'Xóa cuộc trò chuyện' : 'Delete conversation'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setHideConvConfirm(null)}>
              {isVi ? 'Hủy' : 'Cancel'}
            </Button>
            <Button variant="danger" onClick={handleHideConversation}>
              {isVi ? 'Xóa' : 'Delete'}
            </Button>
          </>
        }
      >
        <p>
          {isVi
            ? 'Thao tác này sẽ xóa cuộc trò chuyện và lịch sử tin nhắn khỏi hộp thư của bạn. Người kia vẫn giữ bản sao của họ.'
            : 'This removes the conversation and its history from your inbox. The other person will still keep their copy.'}
        </p>
      </Modal>
    </div>
  );
};

export default MessagesPage;
