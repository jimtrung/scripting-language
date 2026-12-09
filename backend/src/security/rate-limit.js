import { getClientIp, logSecurityEvent } from './security-logger';

const activeStores = new Set();

/**
 * Create a lightweight sliding-window rate-limiting Express middleware.
 * Zero external dependencies; periodic cleanup timer is unref'd so tests exit cleanly.
 */
export function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 20,
  name = 'default',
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
    // Allow bypassing rate limiting explicitly in automated unit/integration test runs
    if (process.env.DISABLE_RATE_LIMIT === 'true') {
      return next();
    }

    const now = Date.now();
    const key = keyGenerator(req);
    const existing = hits.get(key) || [];
    const fresh = existing.filter((ts) => now - ts < windowMs);

    if (fresh.length >= max) {
      const oldest = fresh[0];
      const retryAfterSec = Math.max(
        1,
        Math.ceil((oldest + windowMs - now) / 1000),
      );
      logSecurityEvent(
        'rate_limit_exceeded',
        {
          limiter: name,
          ip: getClientIp(req),
          method: req.method,
          path: req.originalUrl || req.url,
          retryAfterSec,
        },
        'warn',
      );
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        statusCode: 429,
        error: 'Too Many Requests',
        message,
      });
    }

    fresh.push(now);
    hits.set(key, fresh);
    return next();
  };
}

export function resetRateLimiters() {
  for (const store of activeStores) {
    store.clear();
  }
}
