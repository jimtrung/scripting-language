import { Injectable, HttpException, HttpStatus } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { query, withTransaction, isUuid } from '../database/pool';

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';
const SALT_ROUNDS = 10;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DEMO_AVATAR_URL =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb';

// Demo accounts that used to be seeded in memory. They are inserted into the
// database once, idempotently, so existing sample logins keep working.
const DEMO_USERS = [
  { username: 'aretha', plainPassword: 'NF', isPremium: true, role: 'listener' },
  { username: 'fenton', plainPassword: 'joh316', isPremium: false, role: 'listener' },
  { username: 'afif', plainPassword: 'jboss4', isPremium: false, role: 'listener' },
  { username: 'luuk', plainPassword: 'AMI_SW', isPremium: true, role: 'listener' },
  { username: 'elmo', plainPassword: 'CISSUS', isPremium: true, role: 'listener' },
  { username: 'johanna', plainPassword: 'leviton', isPremium: true, role: 'listener' },
  { username: 'bambie', plainPassword: '123123', isPremium: false, role: 'listener' },
  { username: 'moon', plainPassword: '456', isPremium: false, role: 'listener' },
  { username: 'meriann', plainPassword: '1', isPremium: false, role: 'listener' },
  { username: 'walley', plainPassword: 'HPOFFICE DATA', isPremium: false, role: 'listener' },
  { username: 'nettie', plainPassword: '?award', isPremium: false, role: 'listener' },
  { username: 'zain', plainPassword: 'changeonfirstlogin', isPremium: false, role: 'listener' },
  { username: 'admin', plainPassword: 'adminpassword', isPremium: true, role: 'admin' },
  { username: 'artist_jane', plainPassword: 'password123', isPremium: true, role: 'artist' },
];

const USER_FIELDS = `
  id, username, email, role, provider, token,
  is_verified, is_premium, created_at, updated_at
`;

@Injectable()
export class AuthService {
  constructor() {
    this._seedPromise = null;
  }

  async onModuleInit() {
    try {
      await this._seedDemoUsers();
    } catch (err) {
      console.error('[AuthService] Could not seed demo users:', err.message);
    }
  }

  // -----------------------------------------------------------------------
  // Auth
  // -----------------------------------------------------------------------

  /**
   * Register a new user and create an associated profile.
   */
  async signup(username, email, password) {
    if (!username || !email || !password) {
      throw new HttpException(
        'username, email and password are required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const existing = await query(
      'SELECT username, email FROM users WHERE username = $1 OR email = $2',
      [username, email],
    );

    if (existing.rows.some((row) => row.username === username)) {
      throw new HttpException('Username already exists', HttpStatus.CONFLICT);
    }
    if (existing.rows.some((row) => row.email === email)) {
      throw new HttpException('Email already exists', HttpStatus.CONFLICT);
    }

    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);

    let user;
    try {
      user = await withTransaction(async (client) => {
        const inserted = await client.query(
          `INSERT INTO users (username, email, password, role, provider, is_verified, is_premium)
           VALUES ($1, $2, $3, 'listener', 'local', FALSE, FALSE)
           RETURNING ${USER_FIELDS}`,
          [username, email, hashedPassword],
        );

        const created = inserted.rows[0];

        await client.query(
          `INSERT INTO profiles (user_id, name, avatar_url)
           VALUES ($1, $2, NULL)`,
          [created.id, username],
        );

        return created;
      });
    } catch (err) {
      this._handleDuplicateKey(err);
    }

    return { access_token: this._generateToken(user) };
  }

  /**
   * Authenticate an existing user by username + password.
   */
  async signin(username, password) {
    if (!username || typeof username !== 'string' || !username.trim()) {
      throw new HttpException('Username is required', HttpStatus.BAD_REQUEST);
    }
    if (password === undefined || password === null || password === '') {
      throw new HttpException('Password is required', HttpStatus.BAD_REQUEST);
    }

    await this._seedDemoUsers();

    const result = await query('SELECT * FROM users WHERE username = $1', [
      username,
    ]);
    const foundUser = result.rows[0];

    if (!foundUser) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    if (!foundUser.password) {
      throw new HttpException('Invalid credentials', HttpStatus.UNAUTHORIZED);
    }

    const passwordMatch = await bcrypt.compare(password, foundUser.password);
    if (!passwordMatch) {
      throw new HttpException('Invalid credentials', HttpStatus.UNAUTHORIZED);
    }

    return { access_token: this._generateToken(foundUser) };
  }

  /**
   * Issue a fresh access_token for an already-authenticated user.
   */
  async refresh(userId) {
    const user = await this._findUserById(userId);
    return { access_token: this._generateToken(user) };
  }

  // -----------------------------------------------------------------------
  // User / Profile
  // -----------------------------------------------------------------------

  /**
   * Return the user object for the given userId (sans password).
   */
  async me(userId) {
    return this._findUserById(userId, USER_FIELDS);
  }

  /**
   * Return the profile for the authenticated user.
   */
  async getProfile(userId) {
    if (!isUuid(userId)) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const result = await query(
      `SELECT u.id, u.username, u.email, u.role, u.is_verified, u.is_premium,
              u.created_at AS user_created_at, u.updated_at AS user_updated_at,
              p.name, p.avatar_url,
              p.created_at AS profile_created_at,
              p.updated_at AS profile_updated_at
       FROM users u
       LEFT JOIN profiles p ON p.user_id = u.id
       WHERE u.id = $1`,
      [userId],
    );

    const user = result.rows[0];
    if (!user) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    return {
      id: user.id,
      user_id: user.id,
      username: user.username,
      name: user.name || user.username,
      email: user.email,
      avatar_url: user.avatar_url,
      is_verified: user.is_verified,
      is_premium: user.is_premium,
      role: user.role,
      followers: 0,
      following: 0,
      playlists: 0,
      created_at: user.profile_created_at || user.user_created_at,
      updated_at: user.profile_updated_at || user.user_updated_at,
    };
  }

  /**
   * Return a profile by username (public endpoint).
   */
  async getProfileByUsername(username) {
    const result = await query('SELECT id FROM users WHERE username = $1', [
      username,
    ]);

    const targetUser = result.rows[0];
    if (!targetUser) {
      throw new HttpException('Profile not found', HttpStatus.NOT_FOUND);
    }

    return this.getProfile(targetUser.id);
  }

  /**
   * Update the authenticated user's profile (name and/or avatar).
   */
  async updateProfile(userId, { name, avatar } = {}) {
    if (!isUuid(userId)) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const exists = await query('SELECT 1 FROM users WHERE id = $1', [userId]);
    if (!exists.rowCount) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const nameProvided = name !== undefined;
    const avatarProvided = avatar !== undefined;

    await query(
      `INSERT INTO profiles (user_id, name, avatar_url)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE
       SET name = CASE WHEN $4::boolean THEN EXCLUDED.name ELSE profiles.name END,
           avatar_url = CASE WHEN $5::boolean THEN EXCLUDED.avatar_url ELSE profiles.avatar_url END,
           updated_at = now()`,
      [
        userId,
        nameProvided ? name : null,
        avatarProvided ? avatar : null,
        nameProvided,
        avatarProvided,
      ],
    );

    return this.getProfile(userId);
  }

  /**
   * Handle Google OAuth sign-in or auto-registration.
   */
  async googleSignIn(googleProfile) {
    const email = googleProfile.email || 'user.google@gmail.com';
    const name =
      googleProfile.name || googleProfile.username || email.split('@')[0];

    const result = await query('SELECT * FROM users WHERE email = $1', [email]);
    let foundUser = result.rows[0];

    if (!foundUser) {
      const baseUsername = name
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 32) || 'google_user';

      foundUser = await this._createOAuthUser(
        baseUsername,
        name,
        email,
        googleProfile.avatar_url,
      );
    }

    const access_token = this._generateToken(foundUser);
    const refresh_token = await this._generateRefreshToken(foundUser);

    return {
      access_token,
      refresh_token,
      user: {
        id: foundUser.id,
        username: foundUser.username,
        email: foundUser.email,
        role: foundUser.role,
        is_premium: foundUser.is_premium,
      },
    };
  }

  // -----------------------------------------------------------------------
  // Helpers (private)
  // -----------------------------------------------------------------------

  async _findUserById(userId, fields = USER_FIELDS) {
    if (!isUuid(userId)) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const result = await query(
      `SELECT ${fields} FROM users WHERE id = $1`,
      [userId],
    );

    if (!result.rows[0]) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    return result.rows[0];
  }

  async _createOAuthUser(baseUsername, name, email, avatarUrl) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const username =
        attempt === 0
          ? baseUsername
          : `${baseUsername}_${crypto.randomBytes(2).toString('hex')}`;

      try {
        return await withTransaction(async (client) => {
          const inserted = await client.query(
            `INSERT INTO users (username, email, password, role, provider, is_verified, is_premium)
             VALUES ($1, $2, NULL, 'listener', 'google', TRUE, FALSE)
             RETURNING *`,
            [username, email],
          );

          const created = inserted.rows[0];

          await client.query(
            `INSERT INTO profiles (user_id, name, avatar_url)
             VALUES ($1, $2, $3)`,
            [created.id, name, avatarUrl || null],
          );

          return created;
        });
      } catch (err) {
        if (err.code === '23505' && err.constraint === 'users_email_key') {
          const existing = await query(
            'SELECT * FROM users WHERE email = $1',
            [email],
          );
          if (existing.rows[0]) {
            return existing.rows[0];
          }
        }
        if (err.code === '23505' && err.constraint === 'users_username_key') {
          continue;
        }
        throw err;
      }
    }

    throw new HttpException(
      'Unable to create Google account',
      HttpStatus.CONFLICT,
    );
  }

  async _seedDemoUsers() {
    if (!this._seedPromise) {
      this._seedPromise = this._runDemoSeed().catch((err) => {
        // Allow a later attempt if the database was temporarily unavailable.
        this._seedPromise = null;
        throw err;
      });
    }

    return this._seedPromise;
  }

  async _runDemoSeed() {
    const usernames = DEMO_USERS.map((user) => user.username);
    const existing = await query(
      'SELECT id, username FROM users WHERE username = ANY($1::text[])',
      [usernames],
    );
    const existingByUsername = new Map(
      existing.rows.map((row) => [row.username, row]),
    );

    for (const demo of DEMO_USERS) {
      const email = `${demo.username}@example.com`;
      let user = existingByUsername.get(demo.username);

      if (!user) {
        const hashedPassword = await bcrypt.hash(
          demo.plainPassword,
          SALT_ROUNDS,
        );

        const inserted = await query(
          `INSERT INTO users (username, email, password, role, provider, is_verified, is_premium)
           VALUES ($1, $2, $3, $4, 'local', TRUE, $5)
           ON CONFLICT DO NOTHING
           RETURNING id, username`,
          [
            demo.username,
            email,
            hashedPassword,
            demo.role,
            demo.isPremium,
          ],
        );

        user = inserted.rows[0];

        if (!user) {
          const fallback = await query(
            'SELECT id, username FROM users WHERE username = $1 OR email = $2 LIMIT 1',
            [demo.username, email],
          );
          user = fallback.rows[0];
        }
      }

      if (!user) {
        continue;
      }

      const name =
        demo.username.charAt(0).toUpperCase() + demo.username.slice(1);

      await query(
        `INSERT INTO profiles (user_id, name, avatar_url)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id) DO NOTHING`,
        [user.id, name, DEMO_AVATAR_URL],
      );
    }
  }

  _generateToken(user) {
    return jwt.sign(
      { sub: user.id, role: user.role },
      JWT_SECRET,
      { expiresIn: '7d' },
    );
  }

  async _generateRefreshToken(user) {
    const id = crypto.randomUUID();
    const token = jwt.sign(
      { sub: user.id, jti: id },
      JWT_SECRET,
      { expiresIn: '30d' },
    );

    await query(
      `INSERT INTO refresh_tokens (id, user_id, token, expired_at)
       VALUES ($1, $2, $3, $4)`,
      [id, user.id, token, new Date(Date.now() + REFRESH_TOKEN_TTL_MS)],
    );

    return token;
  }

  _handleDuplicateKey(err) {
    if (err && err.code === '23505') {
      if (err.constraint === 'users_email_key') {
        throw new HttpException('Email already exists', HttpStatus.CONFLICT);
      }
      if (err.constraint === 'users_username_key') {
        throw new HttpException('Username already exists', HttpStatus.CONFLICT);
      }
      throw new HttpException('Username or email already exists', HttpStatus.CONFLICT);
    }
    throw err;
  }
}
