import { sequelize } from './orm';
import { models } from './models';
import { query, withTransaction } from './pool';

describe('Sequelize ORM Layer', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('registers all core, subscription, and security models on Sequelize', () => {
    const expectedModels = [
      'User',
      'Profile',
      'Artist',
      'ArtistApplication',
      'Album',
      'Track',
      'Playlist',
      'PlaylistTrack',
      'UserLikesTrack',
      'UserFollowArtist',
      'RefreshToken',
      'PasswordReset',
      'SubscriptionPlan',
      'SubscriptionFeature',
      'UserSubscription',
      'Payment',
      'UserTwoFactor',
      'UserRecoveryCode',
      'UserOAuthAccount',
      'UserSession',
      'DatabaseBackup',
      'ListeningEvent',
      'TrackStat',
      'AdminAuditLog',
      'SubscriptionHistory',
      'PaymentTransaction',
      'PaymentWebhookEvent',
      'Discount',
      'DiscountRedemption',
      'TrackDailyAnalytics',
      'Conversation',
      'ConversationParticipant',
      'Message',
      'Conversation',
      'ConversationParticipant',
      'Message',
      'MusicReport',
      'MusicReportAction',
      'TrackModeration',
      'ArtistNotification',
      'RolePermission',
      'UserPermission',
      'UserViolation',
    ];

    for (const name of expectedModels) {
      expect(models[name]).toBeDefined();
      expect(sequelize.models[name]).toBe(models[name]);
    }

    expect(models.User.getTableName()).toBe('users');
    expect(models.Track.rawAttributes.is_premium_only).toBeDefined();
    expect(models.TrackStat.getTableName()).toBe('track_stats');
    expect(models.ListeningEvent.getTableName()).toBe('listening_events');
    expect(models.AdminAuditLog.getTableName()).toBe('admin_audit_logs');
    expect(models.SubscriptionHistory.getTableName()).toBe('subscription_history');
    expect(models.PaymentTransaction.getTableName()).toBe('payment_transactions');
    expect(models.PaymentWebhookEvent.getTableName()).toBe('payment_webhook_events');
    expect(models.Discount.getTableName()).toBe('discounts');
    expect(models.DiscountRedemption.getTableName()).toBe('discount_redemptions');
    expect(models.TrackDailyAnalytics.getTableName()).toBe('track_daily_analytics');
    expect(models.UserSession.getTableName()).toBe('user_sessions');
    expect(models.DatabaseBackup.getTableName()).toBe('database_backups');
    expect(models.Conversation.getTableName()).toBe('conversations');
    expect(models.ConversationParticipant.getTableName()).toBe('conversation_participants');
    expect(models.Message.getTableName()).toBe('messages');
    expect(models.MusicReport.getTableName()).toBe('music_reports');
    expect(models.MusicReportAction.getTableName()).toBe('music_report_actions');
    expect(models.TrackModeration.getTableName()).toBe('track_moderations');
    expect(models.ArtistNotification.getTableName()).toBe('artist_notifications');
    expect(models.RolePermission.getTableName()).toBe('role_permissions');
    expect(models.UserPermission.getTableName()).toBe('user_permissions');
    expect(models.UserViolation.getTableName()).toBe('user_violations');
  });

  it('configures key ORM associations between entities', () => {
    expect(models.User.associations.profile).toBeDefined();
    expect(models.User.associations.twoFactor).toBeDefined();
    expect(models.User.associations.sessions).toBeDefined();
    expect(models.User.associations.oauthAccounts).toBeDefined();
    expect(models.Artist.associations.tracks).toBeDefined();
    expect(models.Artist.associations.albums).toBeDefined();
    expect(models.Playlist.associations.tracks).toBeDefined();
    expect(models.UserSubscription.associations.plan).toBeDefined();
    expect(models.UserSubscription.associations.payments).toBeDefined();
    expect(models.Conversation.associations.participants).toBeDefined();
    expect(models.Conversation.associations.messages).toBeDefined();
    expect(models.Discount.associations.redemptions).toBeDefined();
    expect(models.DiscountRedemption.associations.discount).toBeDefined();
    expect(models.Track.associations.dailyAnalytics).toBeDefined();
    expect(models.Message.associations.sender).toBeDefined();
    expect(models.Message.associations.replyTo).toBeDefined();
    expect(models.Conversation.associations.participants).toBeDefined();
    expect(models.Conversation.associations.messages).toBeDefined();
    expect(models.Message.associations.sender).toBeDefined();
    expect(models.Message.associations.replyTo).toBeDefined();
  });

  it('routes pool.query() through Sequelize parameterized bind queries', async () => {
    const spy = jest
      .spyOn(sequelize, 'query')
      .mockResolvedValue([[{ id: '1', username: 'alice' }], { rowCount: 1 }]);

    const res = await query('SELECT id, username FROM users WHERE id = $1', ['1']);
    expect(spy).toHaveBeenCalledWith('SELECT id, username FROM users WHERE id = $1', {
      bind: ['1'],
      raw: true,
      transaction: undefined,
    });
    expect(res).toEqual({ rows: [{ id: '1', username: 'alice' }], rowCount: 1 });
  });

  it('routes pool.withTransaction() through Sequelize managed transactions', async () => {
    const fakeTx = { id: 'tx-1' };
    const txSpy = jest
      .spyOn(sequelize, 'transaction')
      .mockImplementation(async (cb) => cb(fakeTx));
    const querySpy = jest
      .spyOn(sequelize, 'query')
      .mockResolvedValue([[{ ok: true }], { rowCount: 1 }]);

    const output = await withTransaction(async (client) => {
      expect(client.transaction).toBe(fakeTx);
      const r = await client.query('SELECT 1 AS ok');
      return r.rows[0].ok;
    });

    expect(txSpy).toHaveBeenCalledTimes(1);
    expect(querySpy).toHaveBeenCalledWith('SELECT 1 AS ok', {
      bind: undefined,
      raw: true,
      transaction: fakeTx,
    });
    expect(output).toBe(true);
  });

  it('rejects stacked multi-statement SQL and invalid query text in pool.query()', async () => {
    await expect(query('')).rejects.toThrow(/must be a non-empty string/i);
    await expect(query(null)).rejects.toThrow(/must be a non-empty string/i);
    await expect(
      query('SELECT 1; DROP TABLE users'),
    ).rejects.toThrow(/Multi-statement SQL/i);
    await expect(
      query('SELECT * FROM users WHERE id = $1; DELETE FROM tracks', ['1']),
    ).rejects.toThrow(/Multi-statement SQL/i);
  });
});
