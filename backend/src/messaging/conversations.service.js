import {
  Injectable,
  Dependencies,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Op, isUuid, withOrmTransaction } from '../database/orm';
import {
  User,
  Profile,
  Artist,
  Conversation,
  ConversationParticipant,
  Message,
} from '../database/models';
import { PresenceService } from './presence.service';
import { buildParticipantPairKey, MAX_SEARCH_LENGTH } from './messaging.security';

/**
 * Format a safe public user summary (never exposes email, password, or tokens).
 */
export function formatMessagingUser(user, presence = null) {
  if (!user) return null;
  const plain = typeof user.get === 'function' ? user.get({ plain: true }) : user;
  const profile = plain.profile || null;
  const artist = plain.artist || null;

  return {
    id: plain.id,
    username: plain.username,
    name: artist?.name || profile?.name || plain.username,
    avatarUrl: artist?.avatar_url || profile?.avatar_url || null,
    role: plain.role || 'listener',
    isVerified: Boolean(artist?.is_verified || plain.is_verified),
    artistId: artist?.id || null,
    online: presence ? Boolean(presence.online) : false,
    lastSeenAt: presence ? presence.lastSeenAt || null : null,
  };
}

function buildMessagePreview(message, viewerId) {
  if (!message) return null;
  const plain = typeof message.get === 'function' ? message.get({ plain: true }) : message;
  const deletedFor = Array.isArray(plain.deleted_for_user_ids)
    ? plain.deleted_for_user_ids
    : [];
  if (deletedFor.includes(viewerId)) {
    return null;
  }

  if (plain.deleted_at) {
    return {
      id: plain.id,
      senderId: plain.sender_id,
      messageType: plain.message_type,
      content: '',
      previewText: 'Message deleted',
      isDeleted: true,
      createdAt: plain.created_at,
    };
  }

  let previewText = plain.content || '';
  if (plain.message_type === 'TRACK') {
    const title = plain.metadata_json?.title || 'a track';
    previewText = plain.content ? `Shared track: ${title} — ${plain.content}` : `Shared a track: ${title}`;
  } else if (plain.message_type === 'PLAYLIST') {
    const name = plain.metadata_json?.name || 'a playlist';
    previewText = plain.content ? `Shared playlist: ${name} — ${plain.content}` : `Shared a playlist: ${name}`;
  } else if (plain.message_type === 'ARTIST') {
    const name = plain.metadata_json?.name || 'an artist';
    previewText = plain.content ? `Shared artist: ${name} — ${plain.content}` : `Shared an artist: ${name}`;
  }

  return {
    id: plain.id,
    senderId: plain.sender_id,
    messageType: plain.message_type,
    content: plain.content,
    previewText: previewText.slice(0, 120),
    isDeleted: false,
    createdAt: plain.created_at,
  };
}

@Injectable()
@Dependencies(PresenceService)
export class ConversationsService {
  constructor(presenceService) {
    this.presenceService = presenceService;
  }

  /**
   * Verify user is a participant of the conversation.
   * Returns identical 403 error for missing or unauthorized IDs to prevent enumeration.
   */
  async assertMembership(userId, conversationId) {
    if (!isUuid(conversationId)) {
      throw new ForbiddenException('Conversation not found or access denied');
    }

    const membership = await ConversationParticipant.findOne({
      where: {
        conversation_id: conversationId,
        user_id: userId,
      },
    });

    if (!membership) {
      throw new ForbiddenException('Conversation not found or access denied');
    }

    return membership;
  }

  /**
   * Return all participant user IDs for a conversation (internal helper).
   */
  async getParticipantUserIds(conversationId) {
    if (!isUuid(conversationId)) return [];
    const rows = await ConversationParticipant.findAll({
      where: { conversation_id: conversationId },
      attributes: ['user_id'],
    });
    return rows.map((r) => r.user_id);
  }

  /**
   * Return all peer user IDs who share at least one conversation with userId
   * (used for scoped presence broadcasts without leaking global online state).
   */
  async getPeerUserIds(userId) {
    if (!isUuid(userId)) return [];
    const myMemberships = await ConversationParticipant.findAll({
      where: { user_id: userId },
      attributes: ['conversation_id'],
    });
    if (myMemberships.length === 0) return [];
    const convIds = myMemberships.map((m) => m.conversation_id);
    const peers = await ConversationParticipant.findAll({
      where: {
        conversation_id: { [Op.in]: convIds },
        user_id: { [Op.ne]: userId },
      },
      attributes: ['user_id'],
    });
    return [...new Set(peers.map((p) => p.user_id))];
  }

  /**
   * Resolve a target user by userId, username, or artistId.
   */
  async resolveTargetUser({ targetUserId, participantId, username, artistId }) {
    const candidateId = targetUserId || participantId || null;

    if (candidateId) {
      if (!isUuid(candidateId)) {
        throw new BadRequestException('Invalid target user ID');
      }
      const user = await User.findByPk(candidateId, {
        attributes: ['id', 'username', 'role', 'is_verified'],
        include: [
          { model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] },
          { model: Artist, as: 'artist', attributes: ['id', 'name', 'avatar_url', 'is_verified'] },
        ],
      });
      if (user) return user;

      // Also allow resolving by artist.id if caller passed an artist ID
      const artist = await Artist.findByPk(candidateId, { attributes: ['id', 'user_id'] });
      if (artist?.user_id) {
        return User.findByPk(artist.user_id, {
          attributes: ['id', 'username', 'role', 'is_verified'],
          include: [
            { model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] },
            { model: Artist, as: 'artist', attributes: ['id', 'name', 'avatar_url', 'is_verified'] },
          ],
        });
      }
      throw new NotFoundException('Target user not found');
    }

    if (artistId) {
      if (!isUuid(artistId)) {
        throw new BadRequestException('Invalid artist ID');
      }
      const artist = await Artist.findByPk(artistId, { attributes: ['id', 'user_id'] });
      if (!artist || !artist.user_id) {
        throw new NotFoundException('This artist does not have an active user account for messaging');
      }
      const user = await User.findByPk(artist.user_id, {
        attributes: ['id', 'username', 'role', 'is_verified'],
        include: [
          { model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] },
          { model: Artist, as: 'artist', attributes: ['id', 'name', 'avatar_url', 'is_verified'] },
        ],
      });
      if (!user) throw new NotFoundException('Target user not found');
      return user;
    }

    if (typeof username === 'string' && username.trim()) {
      const normalized = username.trim();
      const user = await User.findOne({
        where: { username: { [Op.iLike]: normalized } },
        attributes: ['id', 'username', 'role', 'is_verified'],
        include: [
          { model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] },
          { model: Artist, as: 'artist', attributes: ['id', 'name', 'avatar_url', 'is_verified'] },
        ],
      });
      if (!user) throw new NotFoundException('Target user not found');
      return user;
    }

    throw new BadRequestException('targetUserId, username, or artistId is required');
  }

  /**
   * Create a new 1:1 conversation or return the existing one for the same participant pair.
   * Uses participant_pair_key inside a transaction to prevent duplicates under concurrency.
   */
  async createOrGetConversation(userId, payload = {}) {
    const targetUser = await this.resolveTargetUser(payload);

    if (targetUser.id === userId) {
      throw new BadRequestException('Cannot start a conversation with yourself');
    }

    const pairKey = buildParticipantPairKey(userId, targetUser.id);

    const { conversationId, created } = await withOrmTransaction(async (transaction) => {
      let existing = await Conversation.findOne({
        where: { participant_pair_key: pairKey },
        transaction,
      });

      if (existing) {
        // Un-archive for the initiating user if they previously hid/deleted it
        await ConversationParticipant.update(
          { is_archived: false },
          {
            where: { conversation_id: existing.id, user_id: userId, is_archived: true },
            transaction,
          },
        );
        return { conversationId: existing.id, created: false };
      }

      try {
        const conv = await Conversation.create(
          { participant_pair_key: pairKey },
          { transaction },
        );

        await ConversationParticipant.bulkCreate(
          [
            { conversation_id: conv.id, user_id: userId },
            { conversation_id: conv.id, user_id: targetUser.id },
          ],
          { transaction },
        );

        return { conversationId: conv.id, created: true };
      } catch (err) {
        // Handle race condition on unique participant_pair_key
        if (err?.name === 'SequelizeUniqueConstraintError') {
          const raced = await Conversation.findOne({
            where: { participant_pair_key: pairKey },
            transaction,
          });
          if (raced) {
            return { conversationId: raced.id, created: false };
          }
        }
        throw err;
      }
    });

    const conversation = await this.getConversation(userId, conversationId);
    return { ...conversation, created };
  }

  /**
   * List all active (non-archived) conversations for a user with batch-loaded metadata (no N+1).
   */
  async listConversations(userId, { search = '', includeArchived = false } = {}) {
    const membershipWhere = { user_id: userId };
    if (!includeArchived) {
      membershipWhere.is_archived = false;
    }

    const myMemberships = await ConversationParticipant.findAll({
      where: membershipWhere,
    });

    if (myMemberships.length === 0) {
      return { conversations: [], totalUnreadCount: 0 };
    }

    const convIds = myMemberships.map((m) => m.conversation_id);
    const myMembershipByConv = new Map(myMemberships.map((m) => [m.conversation_id, m]));

    // Batch fetch conversations, all participants, and last messages in parallel
    const [conversations, allParticipants] = await Promise.all([
      Conversation.findAll({
        where: { id: { [Op.in]: convIds } },
      }),
      ConversationParticipant.findAll({
        where: { conversation_id: { [Op.in]: convIds } },
        include: [
          {
            model: User,
            as: 'user',
            attributes: ['id', 'username', 'role', 'is_verified'],
            include: [
              { model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] },
              { model: Artist, as: 'artist', attributes: ['id', 'name', 'avatar_url', 'is_verified'] },
            ],
          },
        ],
      }),
    ]);

    const lastMessageIds = conversations
      .map((c) => c.last_message_id)
      .filter(Boolean);

    const lastMessages =
      lastMessageIds.length > 0
        ? await Message.findAll({
            where: { id: { [Op.in]: lastMessageIds } },
          })
        : [];
    const lastMessageById = new Map(lastMessages.map((m) => [m.id, m]));

    // Batch compute unread counts for all conversations without N+1
    const unreadMessages = await Message.findAll({
      where: {
        conversation_id: { [Op.in]: convIds },
        sender_id: { [Op.ne]: userId },
        deleted_at: { [Op.is]: null },
      },
      attributes: ['id', 'conversation_id', 'created_at', 'deleted_for_user_ids'],
    });

    const unreadCountByConv = new Map();
    for (const msg of unreadMessages) {
      const mem = myMembershipByConv.get(msg.conversation_id);
      if (!mem) continue;
      const deletedFor = Array.isArray(msg.deleted_for_user_ids) ? msg.deleted_for_user_ids : [];
      if (deletedFor.includes(userId)) continue;

      const msgTime = new Date(msg.created_at).getTime();
      if (mem.cleared_at && msgTime <= new Date(mem.cleared_at).getTime()) continue;
      if (mem.last_read_at && msgTime <= new Date(mem.last_read_at).getTime()) continue;

      unreadCountByConv.set(
        msg.conversation_id,
        (unreadCountByConv.get(msg.conversation_id) || 0) + 1,
      );
    }

    // Batch fetch online presence for all participants
    const allUserIds = allParticipants.map((p) => p.user_id);
    const presenceMap = await this.presenceService.getStatuses(allUserIds);

    const participantsByConv = new Map();
    for (const p of allParticipants) {
      const list = participantsByConv.get(p.conversation_id) || [];
      list.push(p);
      participantsByConv.set(p.conversation_id, list);
    }

    const searchTerm = String(search || '').trim().toLowerCase().slice(0, MAX_SEARCH_LENGTH);

    const items = [];
    let totalUnreadCount = 0;

    for (const conv of conversations) {
      const myMem = myMembershipByConv.get(conv.id);
      const participants = participantsByConv.get(conv.id) || [];
      const otherParticipant = participants.find((p) => p.user_id !== userId) || null;
      const otherUser = otherParticipant?.user
        ? formatMessagingUser(otherParticipant.user, presenceMap[otherParticipant.user_id])
        : null;

      if (searchTerm) {
        const hay = `${otherUser?.username || ''} ${otherUser?.name || ''}`.toLowerCase();
        if (!hay.includes(searchTerm)) {
          continue;
        }
      }

      const rawUnread = unreadCountByConv.get(conv.id) || 0;
      const unreadCount = rawUnread > 0 ? rawUnread : myMem?.marked_unread ? 1 : 0;
      if (!myMem?.is_muted) {
        totalUnreadCount += unreadCount;
      }

      const rawLastMsg = conv.last_message_id ? lastMessageById.get(conv.last_message_id) : null;
      const lastMsgVisible =
        rawLastMsg &&
        (!myMem?.cleared_at ||
          new Date(rawLastMsg.created_at).getTime() > new Date(myMem.cleared_at).getTime())
          ? buildMessagePreview(rawLastMsg, userId)
          : null;

      items.push({
        id: conv.id,
        participant: otherUser,
        participants: participants.map((p) => ({
          ...formatMessagingUser(p.user, presenceMap[p.user_id]),
          lastReadAt: p.last_read_at || null,
          lastReadMessageId: p.last_read_message_id || null,
        })),
        lastMessage: lastMsgVisible,
        lastMessageAt: conv.last_message_at || conv.updated_at || conv.created_at,
        unreadCount,
        markedUnread: Boolean(myMem?.marked_unread),
        isPinned: Boolean(myMem?.is_pinned),
        isMuted: Boolean(myMem?.is_muted),
        isArchived: Boolean(myMem?.is_archived),
        lastReadAt: myMem?.last_read_at || null,
        otherLastReadAt: otherParticipant?.last_read_at || null,
        createdAt: conv.created_at,
        updatedAt: conv.updated_at,
      });
    }

    // Sort: pinned first, then most recent activity descending
    items.sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      const timeA = new Date(a.lastMessageAt || a.updatedAt || 0).getTime();
      const timeB = new Date(b.lastMessageAt || b.updatedAt || 0).getTime();
      return timeB - timeA;
    });

    return {
      conversations: items,
      totalUnreadCount,
    };
  }

  /**
   * Fetch a single conversation after verifying membership.
   */
  async getConversation(userId, conversationId) {
    const myMem = await this.assertMembership(userId, conversationId);

    const [conv, participants] = await Promise.all([
      Conversation.findByPk(conversationId),
      ConversationParticipant.findAll({
        where: { conversation_id: conversationId },
        include: [
          {
            model: User,
            as: 'user',
            attributes: ['id', 'username', 'role', 'is_verified'],
            include: [
              { model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] },
              { model: Artist, as: 'artist', attributes: ['id', 'name', 'avatar_url', 'is_verified'] },
            ],
          },
        ],
      }),
    ]);

    if (!conv) {
      throw new ForbiddenException('Conversation not found or access denied');
    }

    const lastMessage = conv.last_message_id
      ? await Message.findByPk(conv.last_message_id)
      : null;

    const presenceMap = await this.presenceService.getStatuses(
      participants.map((p) => p.user_id),
    );
    const otherParticipant = participants.find((p) => p.user_id !== userId) || null;
    const otherUser = otherParticipant?.user
      ? formatMessagingUser(otherParticipant.user, presenceMap[otherParticipant.user_id])
      : null;

    const unreadWhere = {
      conversation_id: conversationId,
      sender_id: { [Op.ne]: userId },
      deleted_at: { [Op.is]: null },
    };
    const cutoffs = [myMem.last_read_at, myMem.cleared_at]
      .filter(Boolean)
      .map((d) => new Date(d).getTime());
    if (cutoffs.length > 0) {
      unreadWhere.created_at = { [Op.gt]: new Date(Math.max(...cutoffs)) };
    }
    const rawUnread = await Message.count({ where: unreadWhere });
    const unreadCount = rawUnread > 0 ? rawUnread : myMem.marked_unread ? 1 : 0;

    return {
      id: conv.id,
      participant: otherUser,
      participants: participants.map((p) => ({
        ...formatMessagingUser(p.user, presenceMap[p.user_id]),
        lastReadAt: p.last_read_at || null,
        lastReadMessageId: p.last_read_message_id || null,
      })),
      lastMessage: buildMessagePreview(lastMessage, userId),
      lastMessageAt: conv.last_message_at || conv.updated_at || conv.created_at,
      unreadCount,
      markedUnread: Boolean(myMem.marked_unread),
      isPinned: Boolean(myMem.is_pinned),
      isMuted: Boolean(myMem.is_muted),
      isArchived: Boolean(myMem.is_archived),
      lastReadAt: myMem.last_read_at || null,
      otherLastReadAt: otherParticipant?.last_read_at || null,
      createdAt: conv.created_at,
      updatedAt: conv.updated_at,
    };
  }

  /**
   * Hide/delete a conversation from the user's inbox (does not destroy the other user's history).
   */
  async hideConversation(userId, conversationId) {
    const membership = await this.assertMembership(userId, conversationId);
    const now = new Date();
    await membership.update({
      is_archived: true,
      is_pinned: false,
      marked_unread: false,
      cleared_at: now,
      last_read_at: now,
    });
    return { id: conversationId, archived: true, clearedAt: now.toISOString() };
  }

  async togglePin(userId, conversationId, explicitValue = undefined) {
    const membership = await this.assertMembership(userId, conversationId);
    const nextValue =
      typeof explicitValue === 'boolean' ? explicitValue : !membership.is_pinned;
    await membership.update({ is_pinned: nextValue });
    return { id: conversationId, isPinned: nextValue };
  }

  async toggleMute(userId, conversationId, explicitValue = undefined) {
    const membership = await this.assertMembership(userId, conversationId);
    const nextValue =
      typeof explicitValue === 'boolean' ? explicitValue : !membership.is_muted;
    await membership.update({ is_muted: nextValue });
    return { id: conversationId, isMuted: nextValue };
  }

  async markUnread(userId, conversationId, explicitValue = true) {
    const membership = await this.assertMembership(userId, conversationId);
    const nextValue = typeof explicitValue === 'boolean' ? explicitValue : true;
    await membership.update({ marked_unread: nextValue });
    return { id: conversationId, markedUnread: nextValue };
  }

  async markConversationRead(userId, conversationId, messageId = null) {
    const membership = await this.assertMembership(userId, conversationId);
    const now = new Date();
    const updates = {
      last_read_at: now,
      marked_unread: false,
    };
    if (messageId && isUuid(messageId)) {
      updates.last_read_message_id = messageId;
    }
    await membership.update(updates);
    return {
      conversationId,
      userId,
      lastReadAt: now.toISOString(),
      lastReadMessageId: updates.last_read_message_id || membership.last_read_message_id || null,
    };
  }

  /**
   * Get messaging status for a target user (online presence, existing conversation, canMessage).
   */
  async getMessagingStatus(requesterId, targetId) {
    if (!isUuid(targetId)) {
      throw new BadRequestException('Invalid user ID');
    }

    let user = await User.findByPk(targetId, {
      attributes: ['id', 'username', 'role', 'is_verified'],
      include: [
        { model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] },
        { model: Artist, as: 'artist', attributes: ['id', 'name', 'avatar_url', 'is_verified'] },
      ],
    });

    if (!user) {
      const artist = await Artist.findByPk(targetId, { attributes: ['id', 'user_id'] });
      if (artist?.user_id) {
        user = await User.findByPk(artist.user_id, {
          attributes: ['id', 'username', 'role', 'is_verified'],
          include: [
            { model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] },
            { model: Artist, as: 'artist', attributes: ['id', 'name', 'avatar_url', 'is_verified'] },
          ],
        });
      }
    }

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const pairKey = buildParticipantPairKey(requesterId, user.id);
    const existing = await Conversation.findOne({
      where: { participant_pair_key: pairKey },
      attributes: ['id'],
    });

    const presence = await this.presenceService.getStatus(user.id);

    return {
      user: formatMessagingUser(user, presence),
      canMessage: user.id !== requesterId,
      online: presence.online,
      lastSeenAt: presence.lastSeenAt,
      conversationId: existing ? existing.id : null,
    };
  }

  /**
   * Search users by username or display name to start a new direct message.
   */
  async searchUsersForMessaging(requesterId, queryText = '', limit = 12) {
    const q = String(queryText || '').trim().slice(0, MAX_SEARCH_LENGTH);
    const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 12, 1), 25);

    const where = {
      id: { [Op.ne]: requesterId },
    };

    if (q) {
      where[Op.or] = [
        { username: { [Op.iLike]: `%${q}%` } },
        { '$profile.name$': { [Op.iLike]: `%${q}%` } },
        { '$artist.name$': { [Op.iLike]: `%${q}%` } },
      ];
    }

    const users = await User.findAll({
      where,
      attributes: ['id', 'username', 'role', 'is_verified'],
      include: [
        { model: Profile, as: 'profile', attributes: ['name', 'avatar_url'], required: false },
        { model: Artist, as: 'artist', attributes: ['id', 'name', 'avatar_url', 'is_verified'], required: false },
      ],
      limit: safeLimit,
      order: [['username', 'ASC']],
      subQuery: false,
    });

    const presenceMap = await this.presenceService.getStatuses(users.map((u) => u.id));
    return {
      users: users.map((u) => formatMessagingUser(u, presenceMap[u.id])),
    };
  }
}
