import crypto from 'crypto';
import {
  Injectable,
  BadRequestException,
  UnauthorizedException,
  ConflictException,
} from '@nestjs/common';
import { Op, withOrmTransaction } from '../database/orm';
import { User, Profile, UserOAuthAccount } from '../database/models';
import { getRedisClient } from './otp-store';
import { logSecurityEvent } from '../security/security-logger';

const OAUTH_STATE_TTL_SEC = 10 * 60; // 10 minutes
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const memoryStateStore = new Map();
let cachedGoogleJwks = { keys: [], fetchedAt: 0 };

function base64UrlEncode(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export function generatePkcePair() {
  const verifier = base64UrlEncode(crypto.randomBytes(32));
  const challenge = base64UrlEncode(
    crypto.createHash('sha256').update(verifier, 'ascii').digest(),
  );
  return { verifier, challenge };
}

/**
 * Verify a Google OIDC RS256 ID token against Google's JWKS (signature, iss, aud, exp, nonce).
 */
export async function verifyGoogleIdToken(
  idToken,
  { expectedAudience, expectedNonce, jwksOverride = null } = {},
) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) {
    throw new UnauthorizedException('Malformed OIDC ID token');
  }

  let header;
  let claims;
  try {
    header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8'));
    claims = JSON.parse(base64UrlDecode(parts[1]).toString('utf8'));
  } catch {
    throw new UnauthorizedException('Unreadable OIDC ID token');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new UnauthorizedException('Unsupported OIDC ID token algorithm');
  }

  // Validate issuer, audience, expiration, and nonce
  const validIssuers = ['https://accounts.google.com', 'accounts.google.com'];
  if (!validIssuers.includes(claims.iss)) {
    throw new UnauthorizedException('Invalid OIDC issuer');
  }
  if (expectedAudience && claims.aud !== expectedAudience) {
    throw new UnauthorizedException('Invalid OIDC audience');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (!claims.exp || Number(claims.exp) <= nowSec - 60) {
    throw new UnauthorizedException('Expired OIDC ID token');
  }
  if (expectedNonce && claims.nonce !== expectedNonce) {
    throw new UnauthorizedException('Invalid OIDC nonce');
  }

  // Fetch / use Google JWKS public key for header.kid
  let keys = jwksOverride;
  if (!keys) {
    if (Date.now() - cachedGoogleJwks.fetchedAt > 60 * 60 * 1000 || cachedGoogleJwks.keys.length === 0) {
      const res = await fetch(GOOGLE_JWKS_URL);
      if (!res.ok) {
        throw new UnauthorizedException('Unable to fetch Google OIDC signing keys');
      }
      const data = await res.json();
      cachedGoogleJwks = { keys: data.keys || [], fetchedAt: Date.now() };
    }
    keys = cachedGoogleJwks.keys;
  }

  const jwk = (keys || []).find((k) => k.kid === header.kid);
  if (!jwk) {
    throw new UnauthorizedException('OIDC signing key not found');
  }

  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
  const signature = base64UrlDecode(parts[2]);

  const verified = crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
  if (!verified) {
    throw new UnauthorizedException('Invalid OIDC ID token signature');
  }

  return claims;
}

@Injectable()
export class OAuthService {
  _getProviderConfig(provider) {
    const p = String(provider || '').toLowerCase();
    const baseUrl = (process.env.APP_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');

    if (p === 'google') {
      const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
      const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
      const redirectUri = (
        process.env.GOOGLE_REDIRECT_URL || `${baseUrl}/auth/oauth/google/callback`
      ).trim();
      return {
        provider: 'google',
        configured: Boolean(clientId && clientSecret),
        clientId,
        clientSecret,
        redirectUri,
      };
    }

    if (p === 'github') {
      const clientId = (process.env.GITHUB_CLIENT_ID || '').trim();
      const clientSecret = (process.env.GITHUB_CLIENT_SECRET || '').trim();
      const redirectUri = (
        process.env.GITHUB_REDIRECT_URL || `${baseUrl}/auth/oauth/github/callback`
      ).trim();
      return {
        provider: 'github',
        configured: Boolean(clientId && clientSecret),
        clientId,
        clientSecret,
        redirectUri,
      };
    }

    throw new BadRequestException('Unsupported OAuth provider. Use "google" or "github".');
  }

  getAvailableProviders() {
    return ['google', 'github'].map((p) => {
      const cfg = this._getProviderConfig(p);
      return { provider: p, enabled: cfg.configured };
    });
  }

  listEnabledProviders() {
    return this.getAvailableProviders();
  }

  async _storeState(state, payload) {
    const key = `oauth:state:${state}`;
    const serialized = JSON.stringify(payload);
    try {
      const redis = getRedisClient();
      if (redis && redis.status === 'ready') {
        await redis.set(key, serialized, 'EX', OAUTH_STATE_TTL_SEC);
        return;
      }
    } catch {
      // Fallback to in-memory store
    }
    memoryStateStore.set(key, {
      payload,
      expiresAt: Date.now() + OAUTH_STATE_TTL_SEC * 1000,
    });
  }

  async _consumeState(state) {
    if (!state) return null;
    const key = `oauth:state:${state}`;
    try {
      const redis = getRedisClient();
      if (redis && redis.status === 'ready') {
        const raw = await redis.get(key);
        if (raw) {
          await redis.del(key); // Single-use CSRF state
          return JSON.parse(raw);
        }
      }
    } catch {
      // Fallback
    }
    const entry = memoryStateStore.get(key);
    memoryStateStore.delete(key);
    if (!entry || entry.expiresAt < Date.now()) return null;
    return entry.payload;
  }

  /**
   * Initiate Authorization Code Flow with CSRF state, PKCE (S256), and OIDC nonce.
   * When linkUserId is supplied, the callback securely links the provider to that authenticated user.
   */
  async startAuth(provider, { linkUserId = null } = {}) {
    const cfg = this._getProviderConfig(provider);
    if (!cfg.configured) {
      throw new BadRequestException(`OAuth provider "${provider}" is not configured on this server`);
    }

    const state = base64UrlEncode(crypto.randomBytes(24));
    const nonce = base64UrlEncode(crypto.randomBytes(24));
    const pkce = generatePkcePair();

    await this._storeState(state, {
      provider: cfg.provider,
      nonce,
      codeVerifier: pkce.verifier,
      linkUserId,
      createdAt: Date.now(),
    });

    let authorizationUrl;
    if (cfg.provider === 'google') {
      const params = new URLSearchParams({
        client_id: cfg.clientId,
        redirect_uri: cfg.redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: pkce.challenge,
        code_challenge_method: 'S256',
        access_type: 'offline',
        prompt: 'select_account',
      });
      authorizationUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    } else {
      const params = new URLSearchParams({
        client_id: cfg.clientId,
        redirect_uri: cfg.redirectUri,
        scope: 'read:user user:email',
        state,
      });
      authorizationUrl = `https://github.com/login/oauth/authorize?${params.toString()}`;
    }

    return { provider: cfg.provider, authorizationUrl, state };
  }

  /**
   * Handle OAuth callback: validate single-use state, exchange code (+ PKCE verifier),
   * validate provider identity (OIDC ID token signature/nonce for Google; verified email for GitHub),
   * and enforce safe account linking (never silently takeover an existing local account by email!).
   */
  async handleCallback(provider, { code, state, error: oauthError } = {}) {
    if (oauthError) {
      logSecurityEvent('oauth_callback_provider_error', { provider, oauthError }, 'warn');
      throw new UnauthorizedException(`OAuth provider returned an error: ${oauthError}`);
    }
    if (!code || !state) {
      throw new BadRequestException('Missing OAuth authorization code or state');
    }

    const saved = await this._consumeState(state);
    if (!saved || saved.provider !== String(provider).toLowerCase()) {
      logSecurityEvent('oauth_invalid_state', { provider }, 'high');
      throw new UnauthorizedException('Invalid or expired OAuth state (possible CSRF)');
    }

    const cfg = this._getProviderConfig(provider);
    let profile;

    if (cfg.provider === 'google') {
      profile = await this._exchangeGoogle(cfg, code, saved.codeVerifier, saved.nonce);
    } else {
      profile = await this._exchangeGitHub(cfg, code);
    }

    // Mode 1: Explicit authenticated account linking
    if (saved.linkUserId) {
      await this._linkAccountToUser(saved.linkUserId, cfg.provider, profile);
      return { mode: 'linked', userId: saved.linkUserId, provider: cfg.provider };
    }

    // Mode 2: Login or create account (NEVER auto-link to an existing unlinked local account by email!)
    const existingLink = await UserOAuthAccount.findOne({
      where: { provider: cfg.provider, provider_user_id: profile.providerUserId },
      include: [{ model: User, as: 'user', required: true }],
    });
    if (existingLink?.user) {
      const linkedUser = existingLink.user.get({ plain: true });
      logSecurityEvent('oauth_login_success', {
        userId: linkedUser.id,
        provider: cfg.provider,
      });
      return { mode: 'login', user: linkedUser };
    }

    // Prevent account takeover via unsafe email-based auto-linking
    if (profile.email) {
      const emailConflict = await User.findOne({
        where: { email: { [Op.iLike]: profile.email } },
        attributes: ['id'],
      });
      if (emailConflict) {
        logSecurityEvent(
          'oauth_unsafe_email_link_blocked',
          { provider: cfg.provider, existingUserId: emailConflict.id },
          'warn',
        );
        throw new ConflictException(
          'An account with this email already exists. Please sign in with your password first and link this provider in Account Settings.',
        );
      }
    }

    // Create a brand-new verified user + OAuth link atomically
    const createdUser = await withOrmTransaction(async (transaction) => {
      const baseUsername = (profile.username || profile.email?.split('@')[0] || cfg.provider)
        .replace(/[^a-zA-Z0-9_]/g, '')
        .slice(0, 18) || 'user';
      const uniqueUsername = `${baseUsername}_${crypto.randomBytes(3).toString('hex')}`;

      const userModel = await User.create(
        {
          username: uniqueUsername,
          email: profile.email,
          password: null,
          role: 'listener',
          provider: cfg.provider,
          is_verified: Boolean(profile.emailVerified),
          is_premium: false,
        },
        { transaction },
      );
      const user = userModel.get({ plain: true });

      await Profile.create(
        {
          user_id: user.id,
          name: profile.displayName || uniqueUsername,
          avatar_url: profile.avatarUrl || null,
        },
        { transaction },
      );

      await UserOAuthAccount.create(
        {
          user_id: user.id,
          provider: cfg.provider,
          provider_user_id: profile.providerUserId,
          email: profile.email,
          email_verified: Boolean(profile.emailVerified),
        },
        { transaction },
      );

      return user;
    });

    logSecurityEvent('oauth_signup_success', {
      userId: createdUser.id,
      provider: cfg.provider,
    });
    return { mode: 'login', user: createdUser };
  }

  async _exchangeGoogle(cfg, code, codeVerifier, expectedNonce) {
    const body = new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    });

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const tokenJson = await tokenRes.json();
    if (!tokenRes.ok || !tokenJson.id_token) {
      throw new UnauthorizedException('Google authorization code exchange failed');
    }

    const claims = await verifyGoogleIdToken(tokenJson.id_token, {
      expectedAudience: cfg.clientId,
      expectedNonce,
    });

    if (!claims.sub || !claims.email || claims.email_verified !== true) {
      throw new UnauthorizedException('Google account must have a verified email address');
    }

    return {
      providerUserId: String(claims.sub),
      email: String(claims.email).toLowerCase(),
      emailVerified: true,
      displayName: claims.name || claims.email.split('@')[0],
      username: claims.email.split('@')[0],
      avatarUrl: claims.picture || null,
    };
  }

  async _exchangeGitHub(cfg, code) {
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        code,
        redirect_uri: cfg.redirectUri,
      }),
    });
    const tokenJson = await tokenRes.json();
    if (!tokenRes.ok || !tokenJson.access_token) {
      throw new UnauthorizedException('GitHub authorization code exchange failed');
    }

    const ghHeaders = {
      Authorization: `Bearer ${tokenJson.access_token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Resonance-App',
    };

    const [userRes, emailsRes] = await Promise.all([
      fetch('https://api.github.com/user', { headers: ghHeaders }),
      fetch('https://api.github.com/user/emails', { headers: ghHeaders }),
    ]);

    if (!userRes.ok) {
      throw new UnauthorizedException('Failed to fetch GitHub user profile');
    }
    const ghUser = await userRes.json();
    const ghEmails = emailsRes.ok ? await emailsRes.json() : [];
    const primaryVerified = Array.isArray(ghEmails)
      ? ghEmails.find((e) => e.primary && e.verified) || ghEmails.find((e) => e.verified)
      : null;

    if (!ghUser.id || !primaryVerified?.email) {
      throw new UnauthorizedException('GitHub account must have a verified email address');
    }

    return {
      providerUserId: String(ghUser.id),
      email: String(primaryVerified.email).toLowerCase(),
      emailVerified: true,
      displayName: ghUser.name || ghUser.login,
      username: ghUser.login,
      avatarUrl: ghUser.avatar_url || null,
    };
  }

  async _linkAccountToUser(userId, provider, profile) {
    const existing = await UserOAuthAccount.findOne({
      where: { provider, provider_user_id: profile.providerUserId },
    });
    if (existing && existing.user_id !== userId) {
      throw new ConflictException('This OAuth account is already linked to another user');
    }

    if (existing) {
      await existing.update({
        email: profile.email,
        email_verified: Boolean(profile.emailVerified),
        updated_at: new Date(),
      });
    } else {
      await UserOAuthAccount.create({
        user_id: userId,
        provider,
        provider_user_id: profile.providerUserId,
        email: profile.email,
        email_verified: Boolean(profile.emailVerified),
      });
    }

    logSecurityEvent('oauth_account_linked', { userId, provider });
  }

  async listLinkedAccounts(userId) {
    const rows = await UserOAuthAccount.findAll({
      where: { user_id: userId },
      attributes: ['provider', 'email', 'email_verified', 'created_at'],
      order: [['created_at', 'ASC']],
    });
    return rows.map((r) => r.get({ plain: true }));
  }

  async unlinkAccount(userId, provider) {
    const p = String(provider || '').toLowerCase();
    const [user, links] = await Promise.all([
      User.findByPk(userId, { attributes: ['password'] }),
      UserOAuthAccount.findAll({
        where: { user_id: userId },
        attributes: ['provider'],
      }),
    ]);
    const hasPassword = Boolean(user?.password);
    const otherLinks = links.filter((r) => r.provider !== p);

    if (!hasPassword && otherLinks.length === 0) {
      throw new BadRequestException(
        'Cannot unlink your only sign-in method. Set a password first.',
      );
    }

    await UserOAuthAccount.destroy({
      where: { user_id: userId, provider: p },
    });
    logSecurityEvent('oauth_account_unlinked', { userId, provider: p });
    return { unlinked: true, provider: p };
  }
}
