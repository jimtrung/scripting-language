import { getClientIp, logSecurityEvent } from './security-logger';
import { getRedisClient } from '../auth/otp-store';

const activeStores = new Set();
const memoryBlockedIps = new Map(); // ip -> blockedUntilMs
const memoryStrikes = new Map(); // ip -> number[]

function getBlockConfig() {
  const strikesThreshold = Math.max(
    parseInt(process.env.RATE_LIMIT_BLOCK_STRIKES || '5', 10) || 5,
    2,
  );
  const blockMs =
    (Math.max(parseInt(process.env.RATE_LIMIT_BLOCK_MINUTES || '30', 10) || 30, 1)) *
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

async function isIpTemporarilyBlocked(ip) {
  const redis = getReadyRedis();
  if (redis) {
    try {
      const ttlMs = await redis.pttl(`rl:block:${ip}`);
      if (ttlMs > 0) return Math.ceil(ttlMs / 1000);
      return 0;
    } catch {
      // Fallback to in-memory
    }
  }
  const until = memoryBlockedIps.get(ip);
  if (!until) return 0;
  if (until <= Date.now()) {
    memoryBlockedIps.delete(ip);
    return 0;
  }
  return Math.max(1, Math.ceil((until - Date.now()) / 1000));
}

async function recordAbuseStrike(ip, limiterName) {
  const { strikesThreshold, blockMs } = getBlockConfig();
  const strikeWindowMs = 15 * 60 * 1000;
  const redis = getReadyRedis();

  if (redis) {
    try {
      const strikeKey = `rl:strikes:${ip}`;
      const count = await redis.incr(strikeKey);
      if (count === 1) {
        await redis.pexpire(strikeKey, strikeWindowMs);
      }
      if (count >= strikesThreshold) {
        await redis.set(`rl:block:${ip}`, '1', 'PX', blockMs);
        logSecurityEvent(
          'ip_temporarily_blocked',
          { ip, limiter: limiterName, strikes: count, blockSeconds: Math.ceil(blockMs / 1000) },
          'high',
        );
      }
      return;
    } catch {
      // Fallback
    }
  }

  const now = Date.now();
  const recent = (memoryStrikes.get(ip) || []).filter((ts) => now - ts < strikeWindowMs);
  recent.push(now);
  memoryStrikes.set(ip, recent);
  if (recent.length >= strikesThreshold) {
    memoryBlockedIps.set(ip, now + blockMs);
    logSecurityEvent(
      'ip_temporarily_blocked',
      { ip, limiter: limiterName, strikes: recent.length, blockSeconds: Math.ceil(blockMs / 1000) },
      'high',
    );
  }
}

/**
 * Create a distributed (Redis-backed with in-memory fallback) IP rate limiter
 * with temporary IP blocking on repeated violations and Retry-After headers.
 */
export function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 20,
  name = 'default',
  enableIpBlock = true,
  keyGenerator = (req) => `${name}:${getClientIp(req)}`,
  message = 'Too many requests, please try again later.',
} = {}) {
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
    const key = keyGenerator(req);
    const redis = getReadyRedis();

    // Synchronous fast-path when Redis is not connected (also preserves sync unit test compatibility)
    if (!redis) {
      if (enableIpBlock) {
        const until = memoryBlockedIps.get(ip);
        if (until && until > Date.now()) {
          const retryAfterSec = Math.max(1, Math.ceil((until - Date.now()) / 1000));
          res.setHeader('Retry-After', String(retryAfterSec));
          return res.status(429).json({
            statusCode: 429,
            error: 'Too Many Requests',
            message: 'Your IP has been temporarily blocked due to repeated suspicious requests.',
          });
        }
      }

      const now = Date.now();
      const existing = hits.get(key) || [];
      const fresh = existing.filter((ts) => now - ts < windowMs);

      if (fresh.length >= max) {
        const oldest = fresh[0];
        const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
        if (enableIpBlock) {
          recordAbuseStrike(ip, name).catch(() => {});
        }
        logSecurityEvent(
          'rate_limit_exceeded',
          {
            limiter: name,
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
        if (enableIpBlock) {
          const blockSec = await isIpTemporarilyBlocked(ip);
          if (blockSec > 0) {
            res.setHeader('Retry-After', String(blockSec));
            return res.status(429).json({
              statusCode: 429,
              error: 'Too Many Requests',
              message: 'Your IP has been temporarily blocked due to repeated suspicious requests.',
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
          if (enableIpBlock) {
            await recordAbuseStrike(ip, name);
          }
          logSecurityEvent(
            'rate_limit_exceeded',
            {
              limiter: name,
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
  memoryBlockedIps.clear();
  memoryStrikes.clear();
}
