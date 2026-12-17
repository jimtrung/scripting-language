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
  Track,
  Playlist,
  PlaylistTrack,
  Conversation,
  ConversationParticipant,
  Message,
} from '../database/models';
import { ConversationsService, formatMessagingUser } from './conversations.service';
import {
  normalizeMessageType,
  sanitizeMessageContent,
} from './messaging.security';

const DEFAULT_PAGE_LIMIT = 30;
const MAX_PAGE_LIMIT = 50;

function encodeCursor(createdAt, id) {
  return Buffer.from(
    JSON.stringify({ c: new Date(createdAt).toISOString(), i: id }),
    'utf8',
  ).toString('base64url');
}

function decodeCursor(cursor) {
  if (!cursor || typeof cursor !== 'string') return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      parsed &&
      typeof parsed.c === 'string' &&
      !Number.isNaN(Date.parse(parsed.c)) &&
      isUuid(parsed.i)
    ) {
      return { createdAt: new Date(parsed.c), id: parsed.i };
    }
  } catch {
    // Invalid cursor ignored
  }
  return null;
}

@Injectable()
@Dependencies(ConversationsService)
export class MessagesService {
  constructor(conversationsService) {
    this.conversationsService = conversationsService;
  }

  /**
   * Resolve and validate shared music entity metadata (TRACK, PLAYLIST, ARTIST)
   * so we never store unverified or unauthorized private playlist data.
   */
  async buildMusicMetadata(userId, messageType, rawMetadata = {}) {
    const meta = rawMetadata && typeof rawMetadata === 'object' ? rawMetadata : {};

    if (messageType === 'TEXT') {
      return {};
    }

    if (messageType === 'TRACK') {
      const trackId = meta.trackId || meta.id;
      if (!isUuid(trackId)) {
        throw new BadRequestException('Valid trackId is required for TRACK messages');
      }
      const track = await Track.findOne({
        where: { id: trackId, status: 'published' },
        include: [{ model: Artist, as: 'artist', attributes: ['id', 'name', 'avatar_url'] }],
      });
      if (!track) {
        throw new NotFoundException('Track not found or unavailable');
      }
      return {
        trackId: track.id,
        title: track.title,
        artistId: track.artist_id,
        artistName: track.artist?.name || 'Unknown Artist',
        coverUrl: track.cover_url || null,
        audioUrl: track.audio_url,
        duration: Number(track.duration || 0),
        isPremiumOnly: Boolean(track.is_premium_only),
      };
    }

    if (messageType === 'PLAYLIST') {
      const playlistId = meta.playlistId || meta.id;
      if (!isUuid(playlistId)) {
        throw new BadRequestException('Valid playlistId is required for PLAYLIST messages');
      }
      const playlist = await Playlist.findOne({
        where: { id: playlistId, status: 'active' },
        include: [
          {
            model: User,
            as: 'owner',
            attributes: ['id', 'username'],
            include: [{ model: Profile, as: 'profile', attributes: ['name'] }],
          },
        ],
      });
      if (!playlist) {
        throw new NotFoundException('Playlist not found or unavailable');
      }
      if (!playlist.is_public && playlist.owner_id !== userId) {
        throw new ForbiddenException('You cannot share another user\'s private playlist');
      }
      const [trackCount, firstPlaylistTrack] = await Promise.all([
        PlaylistTrack.count({ where: { playlist_id: playlist.id } }),
        PlaylistTrack.findOne({
          where: { playlist_id: playlist.id },
          order: [['position', 'ASC']],
          include: [{ model: Track, as: 'track', attributes: ['cover_url'] }],
        }),
      ]);
      return {
        playlistId: playlist.id,
        name: playlist.name,
        ownerId: playlist.owner_id,
        ownerName: playlist.owner?.profile?.name || playlist.owner?.username || 'Unknown',
        ownerUsername: playlist.owner?.username || null,
        coverUrl: firstPlaylistTrack?.track?.cover_url || null,
        trackCount,
        isPublic: Boolean(playlist.is_public),
      };
    }

    if (messageType === 'ARTIST') {
      const artistId = meta.artistId || meta.id;
      if (!isUuid(artistId)) {
        throw new BadRequestException('Valid artistId is required for ARTIST messages');
      }
      const artist = await Artist.findByPk(artistId, {
        include: [
          { model: User, as: 'user', attributes: ['id', 'username'] },
        ],
      });
      if (!artist) {
        throw new NotFoundException('Artist not found');
      }
      return {
        artistId: artist.id,
        userId: artist.user_id || null,
        username: artist.user?.username || null,
        name: artist.name,
        avatarUrl: artist.avatar_url || null,
        genre: artist.genre || null,
        isVerified: Boolean(artist.is_verified),
      };
    }

    return {};
  }

  /**
   * Batch format messages with sender summaries and reply-to previews (zero N+1).
   */
  async formatMessages(rawMessages, viewerId) {
    if (!rawMessages || rawMessages.length === 0) return [];

    const senderIds = [...new Set(rawMessages.map((m) => m.sender_id).filter(Boolean))];
    const replyIds = [
      ...new Set(rawMessages.map((m) => m.reply_to_message_id).filter(Boolean)),
    ];

    const [senders, replyMessages] = await Promise.all([
      senderIds.length > 0
        ? User.findAll({
            where: { id: { [Op.in]: senderIds } },
            attributes: ['id', 'username', 'role', 'is_verified'],
            include: [
              { model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] },
              { model: Artist, as: 'artist', attributes: ['id', 'name', 'avatar_url', 'is_verified'] },
            ],
          })
        : [],
      replyIds.length > 0
        ? Message.findAll({
            where: { id: { [Op.in]: replyIds } },
            attributes: ['id', 'sender_id', 'message_type', 'content', 'metadata_json', 'deleted_at', 'deleted_for_user_ids'],
          })
        : [],
    ]);

    // Also load senders for reply messages if not already in senderMap
    const replySenderIds = [
      ...new Set(
        replyMessages
          .map((r) => r.sender_id)
          .filter((id) => id && !senderIds.includes(id)),
      ),
    ];
    if (replySenderIds.length > 0) {
      const extraSenders = await User.findAll({
        where: { id: { [Op.in]: replySenderIds } },
        attributes: ['id', 'username', 'role', 'is_verified'],
        include: [
          { model: Profile, as: 'profile', attributes: ['name', 'avatar_url'] },
          { model: Artist, as: 'artist', attributes: ['id', 'name', 'avatar_url', 'is_verified'] },
        ],
      });
      senders.push(...extraSenders);
    }

    const senderById = new Map(senders.map((u) => [u.id, formatMessagingUser(u)]));
    const replyById = new Map(replyMessages.map((r) => [r.id, r]));

    return rawMessages.map((msg) => {
      const plain = typeof msg.get === 'function' ? msg.get({ plain: true }) : msg;
      const isDeleted = Boolean(plain.deleted_at);
      const replyRaw = plain.reply_to_message_id
        ? replyById.get(plain.reply_to_message_id)
        : null;

      let replyTo = null;
      if (replyRaw) {
        const replyDeletedFor = Array.isArray(replyRaw.deleted_for_user_ids)
          ? replyRaw.deleted_for_user_ids
          : [];
        const replyHidden = Boolean(replyRaw.deleted_at) || replyDeletedFor.includes(viewerId);
        replyTo = {
          id: replyRaw.id,
          senderId: replyRaw.sender_id,
          sender: senderById.get(replyRaw.sender_id) || null,
          messageType: replyRaw.message_type,
          content: replyHidden ? '' : replyRaw.content,
          metadata: replyHidden ? {} : replyRaw.metadata_json || {},
          isDeleted: replyHidden,
        };
      }

      return {
        id: plain.id,
        conversationId: plain.conversation_id,
        senderId: plain.sender_id,
        sender: senderById.get(plain.sender_id) || null,
        messageType: plain.message_type,
        content: isDeleted ? '' : plain.content,
        metadata: isDeleted ? {} : plain.metadata_json || {},
        replyToMessageId: plain.reply_to_message_id || null,
        replyTo,
        isEdited: Boolean(plain.edited_at) && !isDeleted,
        editedAt: plain.edited_at || null,
        isDeleted,
        deletedAt: plain.deleted_at || null,
        createdAt: plain.created_at,
        updatedAt: plain.updated_at,
      };
    });
  }

  /**
   * Cursor-based paginated message history for a conversation.
   */
  async getMessages(userId, conversationId, { cursor = null, limit = DEFAULT_PAGE_LIMIT } = {}) {
    const membership = await this.conversationsService.assertMembership(userId, conversationId);
    const safeLimit = Math.min(
      Math.max(Number.parseInt(limit, 10) || DEFAULT_PAGE_LIMIT, 1),
      MAX_PAGE_LIMIT,
    );

    const where = {
      conversation_id: conversationId,
    };

    if (membership.cleared_at) {
      where.created_at = { [Op.gt]: membership.cleared_at };
    }

    const decoded = decodeCursor(cursor);
    if (decoded) {
      where[Op.and] = [
        {
          [Op.or]: [
            { created_at: { [Op.lt]: decoded.createdAt } },
            {
              created_at: decoded.createdAt,
              id: { [Op.lt]: decoded.id },
            },
          ],
        },
      ];
    }

    // Fetch one extra record to know if there are older pages
    const rows = await Message.findAll({
      where,
      order: [
        ['created_at', 'DESC'],
        ['id', 'DESC'],
      ],
      limit: safeLimit + 1,
    });

    const hasMore = rows.length > safeLimit;
    const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;

    // Filter out messages deleted only for this viewer
    const visibleRows = pageRows.filter((m) => {
      const deletedFor = Array.isArray(m.deleted_for_user_ids) ? m.deleted_for_user_ids : [];
      return !deletedFor.includes(userId);
    });

    const oldest = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && oldest ? encodeCursor(oldest.created_at, oldest.id) : null;

    // Return in chronological order (oldest -> newest) for chat rendering
    visibleRows.reverse();
    const formatted = await this.formatMessages(visibleRows, userId);

    return {
      messages: formatted,
      nextCursor,
      hasMore,
    };
  }

  /**
   * Persist a new message in PostgreSQL inside a transaction.
   * Always derives sender_id from authenticated userId (never trusts payload.senderId).
   */
  async sendMessage(userId, conversationId, payload = {}) {
    await this.conversationsService.assertMembership(userId, conversationId);

    const messageType = normalizeMessageType(payload.messageType || payload.message_type || 'TEXT');
    const isTextOnly = messageType === 'TEXT';
    const content = sanitizeMessageContent(payload.content ?? '', {
      required: isTextOnly,
    });

    const metadata = await this.buildMusicMetadata(
      userId,
      messageType,
      payload.metadata || payload.metadata_json || {},
    );

    const replyToMessageId = payload.replyToMessageId || payload.reply_to_message_id || null;
    if (replyToMessageId) {
      if (!isUuid(replyToMessageId)) {
        throw new BadRequestException('Invalid replyToMessageId');
      }
      const parentMsg = await Message.findOne({
        where: { id: replyToMessageId, conversation_id: conversationId },
        attributes: ['id'],
      });
      if (!parentMsg) {
        throw new BadRequestException('Replied message not found in this conversation');
      }
    }

    const created = await withOrmTransaction(async (transaction) => {
      const msg = await Message.create(
        {
          conversation_id: conversationId,
          sender_id: userId, // Always derived from authenticated session
          message_type: messageType,
          content,
          metadata_json: metadata,
          reply_to_message_id: replyToMessageId,
        },
        { transaction },
      );

      await Conversation.update(
        {
          last_message_id: msg.id,
          last_message_at: msg.created_at,
        },
        { where: { id: conversationId }, transaction },
      );

      // Sender has read up to this message; un-archive for all participants so recipients see the new message
      await ConversationParticipant.update(
        { is_archived: false },
        { where: { conversation_id: conversationId, is_archived: true }, transaction },
      );
      await ConversationParticipant.update(
        {
          last_read_at: msg.created_at,
          last_read_message_id: msg.id,
          marked_unread: false,
        },
        { where: { conversation_id: conversationId, user_id: userId }, transaction },
      );

      return msg;
    });

    const [formatted] = await this.formatMessages([created], userId);
    const participantUserIds = await this.conversationsService.getParticipantUserIds(conversationId);

    return {
      message: formatted,
      participantUserIds,
    };
  }

  /**
   * Edit a sent message (only the original sender can edit, and not after deletion).
   */
  async editMessage(userId, messageId, payload = {}) {
    if (!isUuid(messageId)) {
      throw new NotFoundException('Message not found');
    }

    const message = await Message.findByPk(messageId);
    if (!message) {
      throw new NotFoundException('Message not found');
    }

    await this.conversationsService.assertMembership(userId, message.conversation_id);

    if (message.sender_id !== userId) {
      throw new ForbiddenException('You can only edit your own messages');
    }
    if (message.deleted_at) {
      throw new BadRequestException('Cannot edit a deleted message');
    }

    const content = sanitizeMessageContent(payload.content, { required: true });
    const now = new Date();
    await message.update({
      content,
      edited_at: now,
    });

    const [formatted] = await this.formatMessages([message], userId);
    const participantUserIds = await this.conversationsService.getParticipantUserIds(
      message.conversation_id,
    );

    return {
      message: formatted,
      participantUserIds,
    };
  }

  /**
   * Delete a message either for self ('self') or for everyone ('everyone').
   */
  async deleteMessage(userId, messageId, { scope = 'everyone' } = {}) {
    if (!isUuid(messageId)) {
      throw new NotFoundException('Message not found');
    }

    const normalizedScope = String(scope || 'everyone').toLowerCase();
    if (!['self', 'everyone'].includes(normalizedScope)) {
      throw new BadRequestException("Delete scope must be 'self' or 'everyone'");
    }

    const message = await Message.findByPk(messageId);
    if (!message) {
      throw new NotFoundException('Message not found');
    }

    await this.conversationsService.assertMembership(userId, message.conversation_id);

    if (normalizedScope === 'self') {
      const existing = Array.isArray(message.deleted_for_user_ids)
        ? message.deleted_for_user_ids
        : [];
      if (!existing.includes(userId)) {
        await message.update({
          deleted_for_user_ids: [...existing, userId],
        });
      }
      return {
        id: message.id,
        conversationId: message.conversation_id,
        scope: 'self',
        deletedForUserId: userId,
        participantUserIds: [userId],
      };
    }

    // Delete for everyone: only the original sender is authorized
    if (message.sender_id !== userId) {
      throw new ForbiddenException('You can only delete your own messages for everyone');
    }

    const now = new Date();
    await message.update({
      deleted_at: now,
      content: '',
      metadata_json: {},
    });

    const participantUserIds = await this.conversationsService.getParticipantUserIds(
      message.conversation_id,
    );

    return {
      id: message.id,
      conversationId: message.conversation_id,
      scope: 'everyone',
      deletedAt: now.toISOString(),
      participantUserIds,
    };
  }

  /**
   * Mark a specific message (and everything before it in its conversation) as read.
   */
  async markMessageRead(userId, messageId) {
    if (!isUuid(messageId)) {
      throw new NotFoundException('Message not found');
    }

    const message = await Message.findByPk(messageId, {
      attributes: ['id', 'conversation_id', 'created_at'],
    });
    if (!message) {
      throw new NotFoundException('Message not found');
    }

    const receipt = await this.conversationsService.markConversationRead(
      userId,
      message.conversation_id,
      message.id,
    );

    const participantUserIds = await this.conversationsService.getParticipantUserIds(
      message.conversation_id,
    );

    return {
      ...receipt,
      participantUserIds,
    };
  }
}
