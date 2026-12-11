import crypto from 'crypto';
import {
  Injectable,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { getRedisClient } from '../auth/otp-store';
import { logSecurityEvent } from './security-logger';

const TOKEN_REPLAY_TTL_SEC = 5 * 60;
const memoryConsumedTokens = new Map();

/**
 * Server-side CAPTCHA / Bot Protection supporting Cloudflare Turnstile and Google reCAPTCHA.
 * Features:
 * - Provider response, hostname, action, and freshness validation
 * - Single-use token replay protection via Redis (with in-memory fallback)
 * - Fail-secure when CAPTCHA is required but verification endpoint is unreachable
 */
@Injectable()
export class CaptchaService {
  getConfig() {
    const provider = (process.env.CAPTCHA_PROVIDER || 'none').trim().toLowerCase();
    const secretKey = (process.env.CAPTCHA_SECRET_KEY || '').trim();
    const siteKey = (process.env.CAPTCHA_SITE_KEY || '').trim();
    const expectedHostname = (process.env.CAPTCHA_EXPECTED_HOSTNAME || '').trim().toLowerCase();
    const minScore = Number(process.env.CAPTCHA_MIN_SCORE || '0.5');

    const enabled =
      (provider === 'turnstile' || provider === 'recaptcha') && Boolean(secretKey);

    return {
      enabled,
      provider: enabled ? provider : 'none',
      secretKey,
      siteKey,
      expectedHostname,
      minScore: Number.isFinite(minScore) ? minScore : 0.5,
    };
  }

  getPublicConfig() {
    const cfg = this.getConfig();
    return {
      enabled: cfg.enabled,
      provider: cfg.provider,
      siteKey: cfg.enabled ? cfg.siteKey : '',
    };
  }

  async _markTokenConsumed(token) {
    const digest = crypto.createHash('sha256').update(String(token)).digest('hex');
    const key = `captcha:used:${digest}`;

    try {
      const redis = getRedisClient();
      if (redis && redis.status === 'ready') {
        const set = await redis.set(key, '1', 'EX', TOKEN_REPLAY_TTL_SEC, 'NX');
        return set === 'OK';
      }
    } catch {
      // Fallback to in-memory
    }

    const now = Date.now();
    const existing = memoryConsumedTokens.get(key);
    if (existing && existing > now) {
      return false; // Replay detected
    }
    memoryConsumedTokens.set(key, now + TOKEN_REPLAY_TTL_SEC * 1000);
    return true;
  }

  /**
   * Verify a CAPTCHA token on the backend.
   * When CAPTCHA is disabled (`CAPTCHA_PROVIDER=none`), returns `{ verified: true, skipped: true }`.
   */
  async verify(token, { remoteIp = '', expectedAction = null } = {}) {
    const cfg = this.getConfig();
    if (!cfg.enabled) {
      return { verified: true, skipped: true };
    }

    if (!token || typeof token !== 'string' || token.trim().length < 10) {
      logSecurityEvent('captcha_missing_token', { ip: remoteIp, action: expectedAction }, 'warn');
      throw new BadRequestException('CAPTCHA verification is required');
    }

    const fresh = await this._markTokenConsumed(token);
    if (!fresh) {
      logSecurityEvent('captcha_token_replay', { ip: remoteIp, action: expectedAction }, 'high');
      throw new BadRequestException('CAPTCHA token has already been used');
    }

    const verifyUrl =
      cfg.provider === 'turnstile'
        ? 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
        : 'https://www.google.com/recaptcha/api/siteverify';

    const form = new URLSearchParams({
      secret: cfg.secretKey,
      response: token.trim(),
    });
    if (remoteIp && remoteIp !== 'unknown') {
      form.append('remoteip', remoteIp);
    }

    let json;
    try {
      const res = await fetch(verifyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      json = await res.json();
    } catch (err) {
      logSecurityEvent(
        'captcha_provider_unavailable',
        { provider: cfg.provider, error: err.message },
        'high',
      );
      // Fail securely when CAPTCHA is required but unavailable
      throw new ServiceUnavailableException(
        'Bot verification service is temporarily unavailable. Please try again.',
      );
    }

    if (!json || json.success !== true) {
      logSecurityEvent(
        'captcha_verification_failed',
        {
          provider: cfg.provider,
          ip: remoteIp,
          errors: json?.['error-codes'] || [],
        },
        'warn',
      );
      throw new BadRequestException('CAPTCHA verification failed. Please retry.');
    }

    if (
      cfg.expectedHostname &&
      json.hostname &&
      String(json.hostname).toLowerCase() !== cfg.expectedHostname
    ) {
      logSecurityEvent(
        'captcha_hostname_mismatch',
        { expected: cfg.expectedHostname, received: json.hostname },
        'high',
      );
      throw new BadRequestException('CAPTCHA hostname mismatch');
    }

    if (expectedAction && json.action && json.action !== expectedAction) {
      logSecurityEvent(
        'captcha_action_mismatch',
        { expected: expectedAction, received: json.action },
        'warn',
      );
      throw new BadRequestException('CAPTCHA action mismatch');
    }

    if (typeof json.score === 'number' && json.score < cfg.minScore) {
      logSecurityEvent(
        'captcha_low_score',
        { ip: remoteIp, score: json.score, minScore: cfg.minScore },
        'warn',
      );
      throw new BadRequestException('Suspicious automated activity detected');
    }

    return { verified: true, provider: cfg.provider };
  }
}

export function resetCaptchaMemoryStore() {
  memoryConsumedTokens.clear();
}
