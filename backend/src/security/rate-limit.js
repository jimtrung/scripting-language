import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { getClientIp, logSecurityEvent } from './security-logger';
import { getRedisClient } from '../auth/otp-store';
import { extractUserId, getJwtSecret, JWT_ALGORITHM } from '../auth/jwt-auth.guard';

const activeStores = new Set();
const memoryBlockedSubjects = new Map(); // subject -> blockedUntilMs
const memoryStrikes = new Map(); // subject -> number[]

function getBlockConfig() {
  const strikesThreshold = Math.max(
    parseInt(process.env.RATE_LIMIT_BLOCK_STRIKES || '5', 10) || 5,
    2,
  );
  const blockMs =
    Math.max(parseInt(process.env.RATE_LIMIT_BLOCK_MINUTES || '30', 10) || 30, 1) *
    60 *
    1000;
  return { strikesThreshold, blockMs };
}

function getReadyRedis() {
  if (process.env.NODE_ENV === 'test') return null;
  try {
    const client = getRedisClient();
    if (client && client.status === 'ready') return client;
  } catch {
    // Fallback to in-memory
  }
  return null;
}

/**
 * Resolve the rate-limiting subject for a request, prioritizing user identity
 * over IP so users sharing a NAT/Wi-Fi IP are rate-limited independently.
 *
 * Resolution order:
 *   1. Authenticated JWT user (`user:<userId>`)
 *   2. Account identifier in request body on auth endpoints (`account:<username|email>`)
 *   3. Anonymous browser session cookie (`session:<sha256-prefix>`)
 *   4. Fallback for completely anonymous stateless requests (`anon:<ip>`)
 */
export function resolveRateLimitSubject(req) {
  const userId = extractUserId(req);
  if (userId) {
    return { subject: `user:${userId}`, userId, subjectType: 'user' };
  }

  const rawAccount =
    req?.body && typeof req.body === 'object'
      ? req.body.username || req.body.email || req.body.identifier
      : null;
  if (typeof rawAccount === 'string' && rawAccount.trim().length > 0) {
    const normalized = rawAccount.trim().toLowerCase().slice(0, 120);
    return { subject: `account:${normalized}`, userId: null, subjectType: 'account' };
  }

  const mfaToken =
    (req?.body && typeof req.body === 'object'
      ? req.body.mfaToken || req.body.mfa_token
      : null) || req?.cookies?.mfa_challenge;
  if (typeof mfaToken === 'string' && mfaToken.length >= 20) {
    try {
      const decoded = jwt.verify(mfaToken, getJwtSecret(), {
        algorithms: [JWT_ALGORITHM],
      });
      if (decoded && typeof decoded === 'object' && decoded.type === 'mfa_challenge') {
        const keyPart = String(decoded.jti || decoded.sub || '').slice(0, 64);
        if (keyPart) {
          return { subject: `mfa:${keyPart}`, userId: null, subjectType: 'mfa' };
        }
      }
    } catch {
      // Invalid or expired MFA challenge token falls back to session/IP rate limiting
    }
  }

  const csrfCookie = req?.cookies?.csrf_token;
  if (typeof csrfCookie === 'string' && csrfCookie.length >= 16) {
    const digest = crypto.createHash('sha256').update(csrfCookie).digest('hex').slice(0, 24);
    return { subject: `session:${digest}`, userId: null, subjectType: 'session' };
  }

  return { subject: `anon:${getClientIp(req)}`, userId: null, subjectType: 'anonymous' };
}

async function isSubjectTemporarilyBlocked(subject) {
  const redis = getReadyRedis();
  if (redis) {
    try {
      const ttlMs = await redis.pttl(`rl:block:${subject}`);
      if (ttlMs > 0) return Math.ceil(ttlMs / 1000);
      return 0;
    } catch {
      // Fallback to in-memory
    }
  }
  const until = memoryBlockedSubjects.get(subject);
  if (!until) return 0;
  if (until <= Date.now()) {
    memoryBlockedSubjects.delete(subject);
    return 0;
  }
  return Math.max(1, Math.ceil((until - Date.now()) / 1000));
}

async function recordAbuseStrike(subject, limiterName, meta = {}) {
  const { strikesThreshold, blockMs } = getBlockConfig();
  const strikeWindowMs = 15 * 60 * 1000;
  const redis = getReadyRedis();

  if (redis) {
    try {
      const strikeKey = `rl:strikes:${subject}`;
      const count = await redis.incr(strikeKey);
      if (count === 1) {
        await redis.pexpire(strikeKey, strikeWindowMs);
      }
      if (count >= strikesThreshold) {
        await redis.set(`rl:block:${subject}`, '1', 'PX', blockMs);
        logSecurityEvent(
          'user_temporarily_blocked',
          {
            subject,
            userId: meta.userId || null,
            ip: meta.ip || 'unknown',
            limiter: limiterName,
            strikes: count,
            blockSeconds: Math.ceil(blockMs / 1000),
          },
          'high',
        );
      }
      return;
    } catch {
      // Fallback
    }
  }

  const now = Date.now();
  const recent = (memoryStrikes.get(subject) || []).filter((ts) => now - ts < strikeWindowMs);
  recent.push(now);
  memoryStrikes.set(subject, recent);
  if (recent.length >= strikesThreshold) {
    memoryBlockedSubjects.set(subject, now + blockMs);
    logSecurityEvent(
      'user_temporarily_blocked',
      {
        subject,
        userId: meta.userId || null,
        ip: meta.ip || 'unknown',
        limiter: limiterName,
        strikes: recent.length,
        blockSeconds: Math.ceil(blockMs / 1000),
      },
      'high',
    );
  }
}

/**
 * Create a distributed (Redis-backed with in-memory fallback) per-user rate limiter
 * with temporary per-subject blocking on repeated violations and Retry-After headers.
 */
export function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 20,
  name = 'default',
  enableAbuseBlock = true,
  enableIpBlock, // deprecated alias kept for backwards compatibility
  keyGenerator = (req) => `${name}:${resolveRateLimitSubject(req).subject}`,
  message = 'Too many requests, please try again later.',
} = {}) {
  const abuseBlockEnabled =
    enableIpBlock !== undefined ? Boolean(enableIpBlock) : Boolean(enableAbuseBlock);
  const hits = new Map();
  activeStores.add(hits);

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, timestamps] of hits.entries()) {
      const fresh = timestamps.filter((ts) => now - ts < windowMs);
      if (fresh.length === 0) {
        hits.delete(key);
      } else {
        hits.set(key, fresh);
      }
    }
  }, Math.min(windowMs, 60 * 1000));

  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }

  return function rateLimitMiddleware(req, res, next) {
    if (process.env.DISABLE_RATE_LIMIT === 'true') {
      return next();
    }

    const ip = getClientIp(req);
    const { subject, userId, subjectType } = resolveRateLimitSubject(req);
    const key = keyGenerator(req);
    const redis = getReadyRedis();

    // Synchronous fast-path when Redis is not connected (also preserves sync unit test compatibility)
    if (!redis) {
      if (abuseBlockEnabled) {
        const until = memoryBlockedSubjects.get(subject);
        if (until && until > Date.now()) {
          const retryAfterSec = Math.max(1, Math.ceil((until - Date.now()) / 1000));
          res.setHeader('Retry-After', String(retryAfterSec));
          return res.status(429).json({
            statusCode: 429,
            error: 'Too Many Requests',
            message: 'Your account has been temporarily blocked due to repeated suspicious requests.',
          });
        }
      }

      const now = Date.now();
      const existing = hits.get(key) || [];
      const fresh = existing.filter((ts) => now - ts < windowMs);

      if (fresh.length >= max) {
        const oldest = fresh[0];
        const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
        if (abuseBlockEnabled) {
          recordAbuseStrike(subject, name, { userId, ip }).catch(() => {});
        }
        logSecurityEvent(
          'rate_limit_exceeded',
          {
            limiter: name,
            subject,
            subjectType,
            userId,
            ip,
            method: req.method,
            path: req.originalUrl || req.url,
            retryAfterSec,
          },
          'warn',
        );
        res.setHeader('Retry-After', String(retryAfterSec));
        res.setHeader('X-RateLimit-Limit', String(max));
        res.setHeader('X-RateLimit-Remaining', '0');
        return res.status(429).json({
          statusCode: 429,
          error: 'Too Many Requests',
          message,
        });
      }

      fresh.push(now);
      hits.set(key, fresh);
      res.setHeader('X-RateLimit-Limit', String(max));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - fresh.length)));
      return next();
    }

    // Distributed Redis path (works across multiple backend instances)
    (async () => {
      try {
        if (abuseBlockEnabled) {
          const blockSec = await isSubjectTemporarilyBlocked(subject);
          if (blockSec > 0) {
            res.setHeader('Retry-After', String(blockSec));
            return res.status(429).json({
              statusCode: 429,
              error: 'Too Many Requests',
              message: 'Your account has been temporarily blocked due to repeated suspicious requests.',
            });
          }
        }

        const redisKey = `rl:${key}`;
        const count = await redis.incr(redisKey);
        if (count === 1) {
          await redis.pexpire(redisKey, windowMs);
        }

        if (count > max) {
          const ttlMs = await redis.pttl(redisKey);
          const retryAfterSec = Math.max(1, Math.ceil((ttlMs > 0 ? ttlMs : windowMs) / 1000));
          if (abuseBlockEnabled) {
            await recordAbuseStrike(subject, name, { userId, ip });
          }
          logSecurityEvent(
            'rate_limit_exceeded',
            {
              limiter: name,
              subject,
              subjectType,
              userId,
              ip,
              method: req.method,
              path: req.originalUrl || req.url,
              retryAfterSec,
              store: 'redis',
            },
            'warn',
          );
          res.setHeader('Retry-After', String(retryAfterSec));
          res.setHeader('X-RateLimit-Limit', String(max));
          res.setHeader('X-RateLimit-Remaining', '0');
          return res.status(429).json({
            statusCode: 429,
            error: 'Too Many Requests',
            message,
          });
        }

        res.setHeader('X-RateLimit-Limit', String(max));
        res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - count)));
        return next();
      } catch {
        // Fail open to next() only if Redis throws mid-request
        return next();
      }
    })();
  };
}

export function resetRateLimiters() {
  for (const store of activeStores) {
    store.clear();
  }
  memoryBlockedSubjects.clear();
  memoryStrikes.clear();
}
