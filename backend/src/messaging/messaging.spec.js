import jwt from 'jsonwebtoken';
import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { sequelize } from '../database/orm';
import {
  User,
  Track,
  Playlist,
  PlaylistTrack,
  Artist,
  Conversation,
  ConversationParticipant,
  Message,
} from '../database/models';
import {
  getJwtSecret,
  getJwtIssuer,
  getJwtAudience,
  JWT_ALGORITHM,
} from '../auth/jwt-auth.guard';
import { PresenceService } from './presence.service';
import { ConversationsService } from './conversations.service';
import { MessagesService } from './messages.service';
import { MessagingGateway } from './messaging.gateway';
import { MessagingController } from './messaging.controller';
import {
  buildParticipantPairKey,
  sanitizeMessageContent,
  extractSocketAuth,
  createWsRateLimiter,
  MAX_MESSAGE_LENGTH,
} from './messaging.security';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const USER_C = '33333333-3333-4333-8333-333333333333';
const CONV_ID = '44444444-4444-4444-8444-444444444444';
const MSG_ID = '55555555-5555-4555-8555-555555555555';
const TRACK_ID = '66666666-6666-4666-8666-666666666666';
const PLAYLIST_ID = '77777777-7777-4777-8777-777777777777';
const ARTIST_ID = '88888888-8888-4888-8888-888888888888';

function signAccessToken(userId, role = 'listener', username = 'alice') {
  return jwt.sign(
    { sub: userId, role, username, iss: getJwtIssuer(), aud: getJwtAudience() },
    getJwtSecret(),
    { algorithm: JWT_ALGORITHM, expiresIn: '1h' },
  );
}

describe('Real-Time Messaging System', () => {
  let presenceService;
  let conversationsService;
  let messagesService;
  let gateway;
  let controller;

  beforeEach(() => {
    jest.restoreAllMocks();
    presenceService = new PresenceService();
    conversationsService = new ConversationsService(presenceService);
    messagesService = new MessagesService(conversationsService);
    gateway = new MessagingGateway(conversationsService, messagesService, presenceService);
    controller = new MessagingController(conversationsService, messagesService, gateway);
  });

  describe('Security & Sanitization', () => {
    it('builds order-independent canonical participant pair keys', () => {
      expect(buildParticipantPairKey(USER_A, USER_B)).toBe(
        buildParticipantPairKey(USER_B, USER_A),
      );
    });

    it('sanitizes XSS script tags and HTML from message content', () => {
      const cleaned = sanitizeMessageContent('Hello <script>alert(1)</script><b>world</b>');
      expect(cleaned).not.toContain('<script>');
      expect(cleaned).toContain('&lt;b&gt;world&lt;/b&gt;');
    });

    it('rejects empty required messages and oversized messages', () => {
      expect(() => sanitizeMessageContent('   ', { required: true })).toThrow(
        BadRequestException,
      );
      expect(() =>
        sanitizeMessageContent('a'.repeat(MAX_MESSAGE_LENGTH + 1)),
      ).toThrow(BadRequestException);
    });

    it('authenticates WebSocket handshakes via access_token cookie or Bearer token and rejects unauthenticated/refresh tokens', () => {
      const validToken = signAccessToken(USER_A, 'listener', 'alice');
      const fromCookie = extractSocketAuth({
        handshake: { headers: { cookie: `access_token=${validToken}` } },
      });
      expect(fromCookie).toMatchObject({ userId: USER_A, username: 'alice' });

      const fromAuth = extractSocketAuth({
        handshake: { headers: {}, auth: { token: validToken } },
      });
      expect(fromAuth).toMatchObject({ userId: USER_A });

      const missing = extractSocketAuth({ handshake: { headers: {} } });
      expect(missing).toBeNull();

      const refreshToken = jwt.sign(
        { sub: USER_A, type: 'refresh', iss: getJwtIssuer(), aud: getJwtAudience() },
        getJwtSecret(),
        { algorithm: JWT_ALGORITHM, expiresIn: '7d' },
      );
      expect(
        extractSocketAuth({
          handshake: { headers: { cookie: `access_token=${refreshToken}` } },
        }),
      ).toBeNull();
    });

    it('enforces per-user WebSocket rate limiting', () => {
      const prevDisable = process.env.DISABLE_RATE_LIMIT;
      delete process.env.DISABLE_RATE_LIMIT;
      try {
        const limiter = createWsRateLimiter({ windowMs: 10_000, max: 2 });
        expect(limiter.consume(USER_A).allowed).toBe(true);
        expect(limiter.consume(USER_A).allowed).toBe(true);
        const third = limiter.consume(USER_A);
        expect(third.allowed).toBe(false);
        expect(third.retryAfterSec).toBeGreaterThanOrEqual(1);
        // Independent per user
        expect(limiter.consume(USER_B).allowed).toBe(true);
      } finally {
        if (prevDisable !== undefined) process.env.DISABLE_RATE_LIMIT = prevDisable;
      }
    });
  });

  describe('Conversation Creation & Duplicate Prevention', () => {
    it('prevents starting a conversation with oneself', async () => {
      jest.spyOn(User, 'findByPk').mockResolvedValue({
        id: USER_A,
        username: 'alice',
        role: 'listener',
      });

      await expect(
        conversationsService.createOrGetConversation(USER_A, { targetUserId: USER_A }),
      ).rejects.toThrow(BadRequestException);
    });

    it('creates a new conversation when none exists', async () => {
      jest.spyOn(User, 'findByPk').mockResolvedValue({
        id: USER_B,
        username: 'bob',
        role: 'artist',
      });
      jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb({ id: 'tx-1' }));
      jest.spyOn(Conversation, 'findOne').mockResolvedValue(null);
      const createConvSpy = jest
        .spyOn(Conversation, 'create')
        .mockResolvedValue({ id: CONV_ID });
      const bulkSpy = jest
        .spyOn(ConversationParticipant, 'bulkCreate')
        .mockResolvedValue([]);
      jest.spyOn(conversationsService, 'getConversation').mockResolvedValue({
        id: CONV_ID,
        participant: { id: USER_B, username: 'bob' },
      });

      const result = await conversationsService.createOrGetConversation(USER_A, {
        targetUserId: USER_B,
      });

      expect(result.id).toBe(CONV_ID);
      expect(result.created).toBe(true);
      expect(createConvSpy).toHaveBeenCalledWith(
        { participant_pair_key: buildParticipantPairKey(USER_A, USER_B) },
        expect.any(Object),
      );
      expect(bulkSpy).toHaveBeenCalledWith(
        [
          { conversation_id: CONV_ID, user_id: USER_A },
          { conversation_id: CONV_ID, user_id: USER_B },
        ],
        expect.any(Object),
      );
    });

    it('returns existing conversation instead of creating a duplicate', async () => {
      jest.spyOn(User, 'findByPk').mockResolvedValue({
        id: USER_B,
        username: 'bob',
        role: 'listener',
      });
      jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb({ id: 'tx-2' }));
      jest.spyOn(Conversation, 'findOne').mockResolvedValue({ id: CONV_ID });
      const createConvSpy = jest.spyOn(Conversation, 'create');
      jest.spyOn(ConversationParticipant, 'update').mockResolvedValue([1]);
      jest.spyOn(conversationsService, 'getConversation').mockResolvedValue({
        id: CONV_ID,
        participant: { id: USER_B, username: 'bob' },
      });

      const result = await conversationsService.createOrGetConversation(USER_A, {
        targetUserId: USER_B,
      });

      expect(result.id).toBe(CONV_ID);
      expect(result.created).toBe(false);
      expect(createConvSpy).not.toHaveBeenCalled();
    });
  });

  describe('Membership Authorization & Anti-Enumeration', () => {
    it('denies non-members and invalid conversation IDs with identical ForbiddenException', async () => {
      jest.spyOn(ConversationParticipant, 'findOne').mockResolvedValue(null);

      await expect(
        conversationsService.assertMembership(USER_C, CONV_ID),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        conversationsService.assertMembership(USER_C, 'not-a-uuid'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('blocks unauthenticated requests on controller endpoints', async () => {
      const unauthReq = { headers: {}, cookies: {} };
      await expect(controller.listConversations(unauthReq, {})).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(
        controller.sendMessage(unauthReq, CONV_ID, { content: 'hi' }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('Sending, Editing, Deleting, Read Receipts & Music Sharing', () => {
    it('persists a text message deriving sender_id strictly from authenticated session', async () => {
      jest.spyOn(conversationsService, 'assertMembership').mockResolvedValue({ id: 'mem-1' });
      jest.spyOn(conversationsService, 'getParticipantUserIds').mockResolvedValue([USER_A, USER_B]);
      jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb({ id: 'tx-3' }));

      const now = new Date();
      const createMsgSpy = jest.spyOn(Message, 'create').mockResolvedValue({
        id: MSG_ID,
        conversation_id: CONV_ID,
        sender_id: USER_A,
        message_type: 'TEXT',
        content: 'Hey there!',
        metadata_json: {},
        created_at: now,
        updated_at: now,
      });
      jest.spyOn(Conversation, 'update').mockResolvedValue([1]);
      jest.spyOn(ConversationParticipant, 'update').mockResolvedValue([1]);
      jest.spyOn(User, 'findAll').mockResolvedValue([
        { id: USER_A, username: 'alice', role: 'listener', is_verified: true },
      ]);

      // Attempt to spoof senderId as USER_B
      const { message } = await messagesService.sendMessage(USER_A, CONV_ID, {
        senderId: USER_B,
        content: 'Hey there!',
      });

      expect(createMsgSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          conversation_id: CONV_ID,
          sender_id: USER_A,
          message_type: 'TEXT',
          content: 'Hey there!',
        }),
        expect.any(Object),
      );
      expect(message.senderId).toBe(USER_A);
      expect(message.content).toBe('Hey there!');
    });

    it('shares a published track with verified catalog metadata', async () => {
      jest.spyOn(conversationsService, 'assertMembership').mockResolvedValue({ id: 'mem-1' });
      jest.spyOn(conversationsService, 'getParticipantUserIds').mockResolvedValue([USER_A, USER_B]);
      jest.spyOn(Track, 'findOne').mockResolvedValue({
        id: TRACK_ID,
        title: 'Midnight Vinyl',
        artist_id: ARTIST_ID,
        artist: { id: ARTIST_ID, name: 'The Night Owls', avatar_url: null },
        cover_url: '/covers/vinyl.jpg',
        audio_url: '/audio/vinyl.mp3',
        duration: 215,
        is_premium_only: false,
      });
      jest.spyOn(sequelize, 'transaction').mockImplementation(async (cb) => cb({ id: 'tx-4' }));
      const now = new Date();
      jest.spyOn(Message, 'create').mockImplementation(async (data) => ({
        id: MSG_ID,
        ...data,
        created_at: now,
        updated_at: now,
      }));
      jest.spyOn(Conversation, 'update').mockResolvedValue([1]);
      jest.spyOn(ConversationParticipant, 'update').mockResolvedValue([1]);
      jest.spyOn(User, 'findAll').mockResolvedValue([
        { id: USER_A, username: 'alice', role: 'listener', is_verified: true },
      ]);

      const { message } = await messagesService.sendMessage(USER_A, CONV_ID, {
        messageType: 'TRACK',
        content: 'Check out this track',
        metadata: { trackId: TRACK_ID },
      });

      expect(message.messageType).toBe('TRACK');
      expect(message.metadata).toMatchObject({
        trackId: TRACK_ID,
        title: 'Midnight Vinyl',
        artistName: 'The Night Owls',
        duration: 215,
      });
    });

    it('blocks sharing another user\'s private playlist, allows public playlists', async () => {
      jest.spyOn(conversationsService, 'assertMembership').mockResolvedValue({ id: 'mem-1' });
      jest.spyOn(Playlist, 'findOne').mockResolvedValue({
        id: PLAYLIST_ID,
        name: 'Secret Mix',
        owner_id: USER_B,
        is_public: false,
        status: 'active',
      });

      await expect(
        messagesService.sendMessage(USER_A, CONV_ID, {
          messageType: 'PLAYLIST',
          metadata: { playlistId: PLAYLIST_ID },
        }),
      ).rejects.toThrow(ForbiddenException);

      // Now public playlist succeeds
      jest.spyOn(Playlist, 'findOne').mockResolvedValue({
        id: PLAYLIST_ID,
        name: 'Public Mix',
        owner_id: USER_B,
        is_public: true,
        status: 'active',
        owner: { id: USER_B, username: 'bob', profile: { name: 'Bob' } },
      });
      jest.spyOn(PlaylistTrack, 'count').mockResolvedValue(12);
      jest.spyOn(PlaylistTrack, 'findOne').mockResolvedValue(null);

      const meta = await messagesService.buildMusicMetadata(USER_A, 'PLAYLIST', {
        playlistId: PLAYLIST_ID,
      });
      expect(meta).toMatchObject({
        playlistId: PLAYLIST_ID,
        name: 'Public Mix',
        trackCount: 12,
      });
    });

    it('shares an artist profile with verified metadata', async () => {
      jest.spyOn(Artist, 'findByPk').mockResolvedValue({
        id: ARTIST_ID,
        user_id: USER_B,
        name: 'Luna Beats',
        avatar_url: '/artists/luna.jpg',
        genre: 'Electronic',
        is_verified: true,
        user: { id: USER_B, username: 'lunabeats' },
      });

      const meta = await messagesService.buildMusicMetadata(USER_A, 'ARTIST', {
        artistId: ARTIST_ID,
      });
      expect(meta).toMatchObject({
        artistId: ARTIST_ID,
        username: 'lunabeats',
        name: 'Luna Beats',
        isVerified: true,
      });
    });

    it('allows sender to edit own message and prevents other users from editing', async () => {
      jest.spyOn(conversationsService, 'assertMembership').mockResolvedValue({ id: 'mem-1' });
      jest.spyOn(conversationsService, 'getParticipantUserIds').mockResolvedValue([USER_A, USER_B]);
      const updateSpy = jest.fn().mockImplementation(async function (fields) {
        Object.assign(this, fields);
        return this;
      });
      const mockMsg = {
        id: MSG_ID,
        conversation_id: CONV_ID,
        sender_id: USER_A,
        message_type: 'TEXT',
        content: 'Original',
        metadata_json: {},
        deleted_at: null,
        edited_at: null,
        created_at: new Date(),
        updated_at: new Date(),
        update: updateSpy,
      };
      jest.spyOn(Message, 'findByPk').mockResolvedValue(mockMsg);
      jest.spyOn(User, 'findAll').mockResolvedValue([
        { id: USER_A, username: 'alice', role: 'listener' },
      ]);

      // Non-sender cannot edit
      await expect(
        messagesService.editMessage(USER_B, MSG_ID, { content: 'Hacked' }),
      ).rejects.toThrow(ForbiddenException);

      // Sender can edit
      const { message } = await messagesService.editMessage(USER_A, MSG_ID, {
        content: 'Updated message',
      });
      expect(message.content).toBe('Updated message');
      expect(message.isEdited).toBe(true);
    });

    it('supports deleting messages for self vs for everyone with permission checks', async () => {
      jest.spyOn(conversationsService, 'assertMembership').mockResolvedValue({ id: 'mem-1' });
      jest.spyOn(conversationsService, 'getParticipantUserIds').mockResolvedValue([USER_A, USER_B]);

      const mockMsg = {
        id: MSG_ID,
        conversation_id: CONV_ID,
        sender_id: USER_A,
        deleted_for_user_ids: [],
        deleted_at: null,
        update: jest.fn().mockImplementation(async function (fields) {
          Object.assign(this, fields);
          return this;
        }),
      };
      jest.spyOn(Message, 'findByPk').mockResolvedValue(mockMsg);

      // USER_B cannot delete USER_A's message for everyone
      await expect(
        messagesService.deleteMessage(USER_B, MSG_ID, { scope: 'everyone' }),
      ).rejects.toThrow(ForbiddenException);

      // USER_B CAN delete USER_A's message for self
      const selfRes = await messagesService.deleteMessage(USER_B, MSG_ID, { scope: 'self' });
      expect(selfRes.scope).toBe('self');
      expect(mockMsg.deleted_for_user_ids).toContain(USER_B);

      // USER_A CAN delete own message for everyone
      const everyoneRes = await messagesService.deleteMessage(USER_A, MSG_ID, {
        scope: 'everyone',
      });
      expect(everyoneRes.scope).toBe('everyone');
      expect(mockMsg.deleted_at).toBeTruthy();
    });

    it('records read receipts and clears marked_unread flag', async () => {
      const updateSpy = jest.fn().mockResolvedValue(true);
      jest.spyOn(ConversationParticipant, 'findOne').mockResolvedValue({
        id: 'mem-2',
        conversation_id: CONV_ID,
        user_id: USER_B,
        update: updateSpy,
      });
      jest.spyOn(Message, 'findByPk').mockResolvedValue({
        id: MSG_ID,
        conversation_id: CONV_ID,
        created_at: new Date(),
      });
      jest.spyOn(conversationsService, 'getParticipantUserIds').mockResolvedValue([USER_A, USER_B]);

      const res = await messagesService.markMessageRead(USER_B, MSG_ID);
      expect(res.conversationId).toBe(CONV_ID);
      expect(res.userId).toBe(USER_B);
      expect(res.lastReadMessageId).toBe(MSG_ID);
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          marked_unread: false,
          last_read_message_id: MSG_ID,
        }),
      );
    });
  });
});
