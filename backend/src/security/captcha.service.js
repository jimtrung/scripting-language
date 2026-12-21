import crypto from 'crypto';
import {
  Injectable,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { getRedisClient } from '../auth/otp-store';
import { logSecurityEvent } from './security-logger';

const TOKEN_REPLAY_TTL_SEC = 5 * 60;
const TOKEN_MAX_AGE_MS = 5 * 60 * 1000;
const MAX_TOKEN_LENGTH = 2048;
const SITEVERIFY_TIMEOUT_MS = 10_000;
const LOGIN_FAILURE_THRESHOLD = 3;
const LOGIN_FAILURE_TTL_SEC = 15 * 60;

const memoryConsumedTokens = new Map();
const memoryLoginFailures = new Map(); // key -> { count, expiresAt }
const memoryRiskCounters = new Map(); // key -> { count, expiresAt }

function getReadyRedis() {
  if (process.env.NODE_ENV === 'test') return null;
  try {
    const redis = getRedisClient();
    if (redis && redis.status === 'ready') return redis;
  } catch {
    // Fallback to in-memory
  }
  return null;
}

function hashKeyPart(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex').slice(0, 32);
}

function parseBoolEnv(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const normalized = String(raw).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  return null;
}

function parseHostnames(raw) {
  return new Set(
    String(raw || '')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  );
}

/**
 * Server-side CAPTCHA / Bot Protection supporting Cloudflare Turnstile (primary)
 * and Google reCAPTCHA (legacy fallback).
 *
 * Features:
 * - Unified env resolution (`TURNSTILE_*` preferred, `CAPTCHA_*` backward-compatible)
 * - Provider response, hostname allowlist, action, and `challenge_ts` freshness validation
 * - Single-use token replay protection via Redis (with in-memory fallback)
 * - Fail-secure 503 with 10s timeout when verification endpoint is unreachable
 * - Risk-based conditional triggers (login failures >= 3, OAuth/search/payment/report bursts)
 * - Zero logging of raw CAPTCHA secrets or tokens
 */
@Injectable()
export class CaptchaService {
  getConfig() {
    const turnstileEnabledFlag = parseBoolEnv(process.env.TURNSTILE_ENABLED);
    const rawProvider = (process.env.CAPTCHA_PROVIDER || '').trim().toLowerCase();

    const secretKey = (
      process.env.TURNSTILE_SECRET_KEY ||
      process.env.CAPTCHA_SECRET_KEY ||
      ''
    ).trim();
    const siteKey = (
      process.env.TURNSTILE_SITE_KEY ||
      process.env.CAPTCHA_SITE_KEY ||
      ''
    ).trim();
    const expectedHostnameRaw = (
      process.env.TURNSTILE_EXPECTED_HOSTNAME ||
      process.env.CAPTCHA_EXPECTED_HOSTNAME ||
      ''
    ).trim();
    const expectedHostnames = parseHostnames(expectedHostnameRaw);
    const minScore = Number(process.env.CAPTCHA_MIN_SCORE || '0.5');

    let provider = 'none';
    if (turnstileEnabledFlag === false) {
      provider = 'none';
    } else if (turnstileEnabledFlag === true) {
      provider = secretKey ? 'turnstile' : 'none';
    } else if (rawProvider === 'turnstile' || rawProvider === 'recaptcha') {
      provider = secretKey ? rawProvider : 'none';
    } else if (!rawProvider && secretKey && process.env.TURNSTILE_SECRET_KEY) {
      provider = 'turnstile';
    }

    const enabled = provider !== 'none';

    return {
      enabled,
      provider,
      secretKey,
      siteKey,
      expectedHostname: expectedHostnameRaw.toLowerCase(),
      expectedHostnames,
      minScore: Number.isFinite(minScore) ? minScore : 0.5,
      loginFailureThreshold: LOGIN_FAILURE_THRESHOLD,
    };
  }

  getPublicConfig() {
    const cfg = this.getConfig();
    return {
      enabled: cfg.enabled,
      provider: cfg.provider,
      siteKey: cfg.enabled ? cfg.siteKey : '',
      loginFailureThreshold: cfg.loginFailureThreshold,
    };
  }

  /**
   * Extract a Turnstile / CAPTCHA token from request body, headers, or query params.
   */
  extractToken(req, body = null) {
    const srcBody = body && typeof body === 'object' ? body : req?.body;
    const candidates = [
      srcBody?.['cf-turnstile-response'],
      srcBody?.turnstileToken,
      srcBody?.captchaToken,
      srcBody?.captcha_token,
      req?.headers?.['x-turnstile-token'],
      req?.headers?.['x-captcha-token'],
      req?.query?.turnstileToken,
      req?.query?.captchaToken,
    ];
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim()) {
        return candidate.trim();
      }
    }
    return '';
  }

  async _markTokenConsumed(token) {
    const digest = crypto.createHash('sha256').update(String(token)).digest('hex');
    const key = `captcha:used:${digest}`;

    const redis = getReadyRedis();
    if (redis) {
      try {
        const set = await redis.set(key, '1', 'EX', TOKEN_REPLAY_TTL_SEC, 'NX');
        return set === 'OK';
      } catch {
        // Fallback to in-memory
      }
    }

    const now = Date.now();
    const existing = memoryConsumedTokens.get(key);
    if (existing && existing > now) {
      return false; // Replay detected
    }
    memoryConsumedTokens.set(key, now + TOKEN_REPLAY_TTL_SEC * 1000);
    return true;
  }

  _loginFailureKey(identifier, remoteIp) {
    const normalizedId = String(identifier || '').trim().toLowerCase();
    const normalizedIp = String(remoteIp || 'unknown').trim().toLowerCase();
    return `captcha:login_fail:${hashKeyPart(`${normalizedId}|${normalizedIp}`)}`;
  }

  async getLoginFailureCount(identifier, remoteIp = '') {
    const key = this._loginFailureKey(identifier, remoteIp);
    const redis = getReadyRedis();
    if (redis) {
      try {
        const val = await redis.get(key);
        return Math.max(0, Number.parseInt(val || '0', 10) || 0);
      } catch {
        // Fallback to in-memory
      }
    }
    const entry = memoryLoginFailures.get(key);
    if (!entry || entry.expiresAt <= Date.now()) {
      memoryLoginFailures.delete(key);
      return 0;
    }
    return entry.count;
  }

  async isLoginCaptchaRequired(identifier, remoteIp = '') {
    const cfg = this.getConfig();
    if (!cfg.enabled) return false;
    const count = await this.getLoginFailureCount(identifier, remoteIp);
    return count >= cfg.loginFailureThreshold;
  }

  async recordFailedLogin(identifier, remoteIp = '') {
    const cfg = this.getConfig();
    const key = this._loginFailureKey(identifier, remoteIp);
    let count = 1;

    const redis = getReadyRedis();
    if (redis) {
      try {
        count = await redis.incr(key);
        if (count === 1) {
          await redis.expire(key, LOGIN_FAILURE_TTL_SEC);
        }
      } catch {
        count = this._incrMemoryCounter(memoryLoginFailures, key, LOGIN_FAILURE_TTL_SEC * 1000);
      }
    } else {
      count = this._incrMemoryCounter(memoryLoginFailures, key, LOGIN_FAILURE_TTL_SEC * 1000);
    }

    return {
      count,
      captchaRequired: cfg.enabled && count >= cfg.loginFailureThreshold,
    };
  }

  async clearFailedLogin(identifier, remoteIp = '') {
    const key = this._loginFailureKey(identifier, remoteIp);
    memoryLoginFailures.delete(key);
    const redis = getReadyRedis();
    if (redis) {
      try {
        await redis.del(key);
      } catch {
        // Ignore Redis cleanup failure
      }
    }
  }

  _incrMemoryCounter(store, key, ttlMs) {
    const now = Date.now();
    const entry = store.get(key);
    if (!entry || entry.expiresAt <= now) {
      store.set(key, { count: 1, expiresAt: now + ttlMs });
      return 1;
    }
    entry.count += 1;
    return entry.count;
  }

  async _incrementRiskCounter(scope, subject, windowSec) {
    const key = `captcha:risk:${scope}:${hashKeyPart(subject)}`;
    const redis = getReadyRedis();
    if (redis) {
      try {
        const count = await redis.incr(key);
        if (count === 1) {
          await redis.expire(key, windowSec);
        }
        return count;
      } catch {
        // Fallback to in-memory
      }
    }
    return this._incrMemoryCounter(memoryRiskCounters, key, windowSec * 1000);
  }

  /**
   * Risk-based conditional CAPTCHA enforcement.
   * Normal traffic below `threshold` within `windowSec` passes with zero friction.
   * Once `count > threshold`, a valid Turnstile token is required.
   */
  async enforceConditional(
    scope,
    subject,
    token,
    { remoteIp = '', expectedAction = scope, threshold = 10, windowSec = 60 } = {},
  ) {
    const cfg = this.getConfig();
    if (!cfg.enabled) {
      return { verified: true, skipped: true, triggered: false };
    }

    const count = await this._incrementRiskCounter(scope, subject || remoteIp || 'anon', windowSec);
    if (count <= threshold) {
      return { verified: true, skipped: true, triggered: false, count };
    }

    const res = await this.verify(token, { remoteIp, expectedAction });
    return { ...res, triggered: true, count };
  }

  /**
   * Verify a CAPTCHA token on the backend.
   * When CAPTCHA is disabled, returns `{ verified: true, skipped: true }`.
   */
  async verify(token, { remoteIp = '', expectedAction = null, idempotencyKey = null } = {}) {
    const cfg = this.getConfig();
    if (!cfg.enabled) {
      return { verified: true, skipped: true };
    }

    const trimmedToken = typeof token === 'string' ? token.trim() : '';
    if (!trimmedToken || trimmedToken.length < 10 || trimmedToken.length > MAX_TOKEN_LENGTH) {
      logSecurityEvent('captcha_missing_token', { ip: remoteIp, action: expectedAction }, 'warn');
      throw new BadRequestException({
        code: 'CAPTCHA_REQUIRED',
        captchaRequired: true,
        message: 'CAPTCHA verification is required',
      });
    }

    const fresh = await this._markTokenConsumed(trimmedToken);
    if (!fresh) {
      logSecurityEvent('captcha_token_replay', { ip: remoteIp, action: expectedAction }, 'high');
      throw new BadRequestException({
        code: 'CAPTCHA_REPLAY',
        captchaRequired: true,
        message: 'CAPTCHA token has already been used. Please complete the challenge again.',
      });
    }

    const verifyUrl =
      cfg.provider === 'turnstile'
        ? 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
        : 'https://www.google.com/recaptcha/api/siteverify';

    const form = new URLSearchParams({
      secret: cfg.secretKey,
      response: trimmedToken,
    });
    if (remoteIp && remoteIp !== 'unknown') {
      form.append('remoteip', remoteIp);
    }
    if (cfg.provider === 'turnstile' && idempotencyKey) {
      form.append('idempotency_key', String(idempotencyKey).slice(0, 64));
    }

    let json;
    try {
      const fetchOptions = {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      };
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        fetchOptions.signal = AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS);
      }

      const res = await fetch(verifyUrl, fetchOptions);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      json = await res.json();
    } catch (err) {
      logSecurityEvent(
        'captcha_provider_unavailable',
        { provider: cfg.provider, error: err?.name === 'TimeoutError' ? 'timeout' : err?.message },
        'high',
      );
      throw new ServiceUnavailableException({
        code: 'CAPTCHA_UNAVAILABLE',
        message: 'Bot verification service is temporarily unavailable. Please try again.',
      });
    }

    if (!json || json.success !== true) {
      const errorCodes = Array.isArray(json?.['error-codes']) ? json['error-codes'] : [];
      const isExpired = errorCodes.includes('timeout-or-duplicate');
      logSecurityEvent(
        'captcha_verification_failed',
        {
          provider: cfg.provider,
          ip: remoteIp,
          action: expectedAction,
          errors: errorCodes,
        },
        'warn',
      );
      throw new BadRequestException({
        code: isExpired ? 'CAPTCHA_EXPIRED' : 'CAPTCHA_INVALID',
        captchaRequired: true,
        message: isExpired
          ? 'CAPTCHA verification expired. Please retry.'
          : 'CAPTCHA verification failed. Please retry.',
      });
    }

    // Validate challenge_ts expiration when returned by Cloudflare
    if (json.challenge_ts) {
      const challengeTime = Date.parse(json.challenge_ts);
      if (Number.isFinite(challengeTime) && Date.now() - challengeTime > TOKEN_MAX_AGE_MS) {
        logSecurityEvent(
          'captcha_token_expired',
          { provider: cfg.provider, ip: remoteIp, action: expectedAction },
          'warn',
        );
        throw new BadRequestException({
          code: 'CAPTCHA_EXPIRED',
          captchaRequired: true,
          message: 'CAPTCHA verification expired. Please retry.',
        });
      }
    }

    // Validate expected hostname allowlist (strict when configured)
    if (cfg.expectedHostnames.size > 0) {
      const receivedHostname = String(json.hostname || '').trim().toLowerCase();
      if (!receivedHostname || !cfg.expectedHostnames.has(receivedHostname)) {
        logSecurityEvent(
          'captcha_hostname_mismatch',
          { expected: Array.from(cfg.expectedHostnames), received: receivedHostname || null },
          'high',
        );
        throw new BadRequestException({
          code: 'CAPTCHA_HOSTNAME_MISMATCH',
          captchaRequired: true,
          message: 'CAPTCHA hostname mismatch',
        });
      }
    }

    // Validate expected action when specified
    if (expectedAction && json.action !== expectedAction) {
      logSecurityEvent(
        'captcha_action_mismatch',
        { expected: expectedAction, received: json.action || null },
        'warn',
      );
      throw new BadRequestException({
        code: 'CAPTCHA_ACTION_MISMATCH',
        captchaRequired: true,
        message: 'CAPTCHA action mismatch',
      });
    }

    if (typeof json.score === 'number' && json.score < cfg.minScore) {
      logSecurityEvent(
        'captcha_low_score',
        { ip: remoteIp, score: json.score, minScore: cfg.minScore },
        'warn',
      );
      throw new BadRequestException({
        code: 'CAPTCHA_LOW_SCORE',
        captchaRequired: true,
        message: 'Suspicious automated activity detected',
      });
    }

    return { verified: true, provider: cfg.provider };
  }
}

export function resetCaptchaMemoryStore() {
  memoryConsumedTokens.clear();
  memoryLoginFailures.clear();
  memoryRiskCounters.clear();
}
