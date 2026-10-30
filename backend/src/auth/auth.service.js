import { Injectable, HttpException, HttpStatus } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';
const SALT_ROUNDS = 10;

// ---------------------------------------------------------------------------
// In-memory data stores (pre-seeded with test dataset and default accounts)
// ---------------------------------------------------------------------------
const users = new Map(); // id -> User
const profiles = new Map(); // user_id -> Profile
const refreshTokens = new Map(); // id -> RefreshToken

// Seed predefined users
const initialUsers = [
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

for (const u of initialUsers) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const hashedPassword = bcrypt.hashSync(u.plainPassword, 8);

  const user = {
    id,
    username: u.username,
    email: `${u.username}@example.com`,
    password: hashedPassword,
    role: u.role,
    provider: 'local',
    token: null,
    is_verified: true,
    is_premium: u.isPremium,
    created_at: now,
    updated_at: now,
  };
  users.set(id, user);

  const profile = {
    user_id: id,
    name: u.username.charAt(0).toUpperCase() + u.username.slice(1),
    avatar_url: `https://images.unsplash.com/photo-1534528741775-53994a69daeb`,
    created_at: now,
    updated_at: now,
  };
  profiles.set(id, profile);
}

@Injectable()
export class AuthService {
  // -----------------------------------------------------------------------
  // Auth
  // -----------------------------------------------------------------------

  /**
   * Register a new user and create an associated profile.
   */
  async signup(username, email, password) {
    if (!username || !email || !password) {
      throw new HttpException('username, email and password are required', HttpStatus.BAD_REQUEST);
    }

    for (const user of users.values()) {
      if (user.username === username) {
        throw new HttpException('Username already exists', HttpStatus.CONFLICT);
      }
      if (user.email === email) {
        throw new HttpException('Email already exists', HttpStatus.CONFLICT);
      }
    }

    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);
    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    const user = {
      id,
      username,
      email,
      password: hashedPassword,
      role: 'listener',
      provider: 'local',
      token: null,
      is_verified: false,
      is_premium: false,
      created_at: now,
      updated_at: now,
    };

    users.set(id, user);

    const profile = {
      user_id: id,
      name: username,
      avatar_url: null,
      created_at: now,
      updated_at: now,
    };

    profiles.set(id, profile);

    const access_token = this._generateToken(user);
    return { access_token };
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

    let foundUser = null;
    for (const user of users.values()) {
      // Username is case-sensitive
      if (user.username === username) {
        foundUser = user;
        break;
      }
    }

    if (!foundUser) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const passwordMatch = await bcrypt.compare(password, foundUser.password);
    if (!passwordMatch) {
      throw new HttpException('Invalid credentials', HttpStatus.UNAUTHORIZED);
    }

    const access_token = this._generateToken(foundUser);
    return { access_token };
  }

  /**
   * Issue a fresh access_token for an already-authenticated user.
   */
  async refresh(userId) {
    const user = users.get(userId);
    if (!user) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const access_token = this._generateToken(user);
    return { access_token };
  }

  // -----------------------------------------------------------------------
  // User / Profile
  // -----------------------------------------------------------------------

  /**
   * Return the user object for the given userId (sans password).
   */
  async me(userId) {
    const user = users.get(userId);
    if (!user) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }
    return this._sanitizeUser(user);
  }

  /**
   * Return the profile for the authenticated user.
   */
  async getProfile(userId) {
    const user = users.get(userId);
    if (!user) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const profile = profiles.get(userId) || {
      user_id: userId,
      name: user.username,
      avatar_url: null,
      created_at: user.created_at,
      updated_at: user.updated_at,
    };

    return {
      id: user.id,
      user_id: user.id,
      username: user.username,
      name: profile.name || user.username,
      email: user.email,
      avatar_url: profile.avatar_url,
      is_verified: user.is_verified,
      is_premium: user.is_premium,
      role: user.role,
      followers: 0,
      following: 0,
      playlists: 0,
      created_at: profile.created_at,
      updated_at: profile.updated_at,
    };
  }

  /**
   * Return a profile by username (public endpoint).
   */
  async getProfileByUsername(username) {
    let targetUser = null;
    for (const user of users.values()) {
      if (user.username === username) {
        targetUser = user;
        break;
      }
    }

    if (!targetUser) {
      throw new HttpException('Profile not found', HttpStatus.NOT_FOUND);
    }

    return this.getProfile(targetUser.id);
  }

  /**
   * Update the authenticated user's profile (name and/or avatar).
   */
  async updateProfile(userId, { name, avatar }) {
    const user = users.get(userId);
    if (!user) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    let profile = profiles.get(userId);
    if (!profile) {
      profile = {
        user_id: userId,
        name: user.username,
        avatar_url: null,
        created_at: user.created_at,
        updated_at: user.updated_at,
      };
    }

    if (name !== undefined) {
      profile.name = name;
    }
    if (avatar !== undefined) {
      profile.avatar_url = avatar;
    }
    profile.updated_at = new Date().toISOString();

    profiles.set(userId, profile);
    return this.getProfile(userId);
  }

  // -----------------------------------------------------------------------
  // Helpers (private)
  // -----------------------------------------------------------------------

  _generateToken(user) {
    return jwt.sign(
      { sub: user.id, role: user.role },
      JWT_SECRET,
      { expiresIn: '7d' },
    );
  }

  _sanitizeUser(user) {
    const { password, ...rest } = user;
    return rest;
  }
}
