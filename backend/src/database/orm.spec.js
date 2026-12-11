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
      'Album',
      'Track',
      'Playlist',
      'PlaylistTrack',
      'UserLikesTrack',
      'UserFollowArtist',
      'RefreshToken',
      'PasswordReset',
      'SubscriptionPlan',
      'UserSubscription',
      'Payment',
      'UserTwoFactor',
      'UserRecoveryCode',
      'UserOAuthAccount',
      'UserSession',
      'DatabaseBackup',
    ];

    for (const name of expectedModels) {
      expect(models[name]).toBeDefined();
      expect(sequelize.models[name]).toBe(models[name]);
    }

    expect(models.User.getTableName()).toBe('users');
    expect(models.UserSession.getTableName()).toBe('user_sessions');
    expect(models.DatabaseBackup.getTableName()).toBe('database_backups');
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
});
