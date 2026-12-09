import crypto from 'crypto';
import Redis from 'ioredis';

export const OTP_TTL_SECONDS = 10 * 60; // 10 minutes
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;

let redisInstance = null;

function createRedisClient() {
  const redisUrl = process.env.REDIS_URL;
  const options = {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
    connectTimeout: 5000,
    retryStrategy: (times) => (times > 3 ? null : Math.min(times * 200, 1000)),
  };

  const client = redisUrl
    ? new Redis(redisUrl, options)
    : new Redis({
        host: process.env.REDIS_HOST || '127.0.0.1',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
        password: process.env.REDIS_PASSWORD || undefined,
        db: parseInt(process.env.REDIS_DB || '0', 10),
        ...options,
      });

  client.on('error', (err) => {
    console.warn('[Redis] Connection error:', err.message);
  });

  return client;
}

export function getRedisClient() {
  if (!redisInstance || redisInstance.status === 'end') {
    redisInstance = createRedisClient();
  }
  return redisInstance;
}

/** Allow injecting a mock Redis client in unit tests. */
export function setRedisClient(client) {
  redisInstance = client;
}

export async function closeRedis() {
  if (redisInstance && typeof redisInstance.quit === 'function') {
    try {
      await redisInstance.quit();
    } catch (_) {}
  }
  redisInstance = null;
}

async function ensureConnected(client) {
  if (
    (client.status === 'wait' || client.status === 'close') &&
    typeof client.connect === 'function'
  ) {
    await client.connect();
  }
}

export async function isRedisAvailable() {
  try {
    const client = getRedisClient();
    await ensureConnected(client);
    const pong = await client.ping();
    return pong === 'PONG';
  } catch {
    return false;
  }
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function otpKey(email) {
  return `otp:verify:${normalizeEmail(email)}`;
}

function attemptsKey(email) {
  return `otp:verify:attempts:${normalizeEmail(email)}`;
}

function cooldownKey(email) {
  return `otp:verify:cooldown:${normalizeEmail(email)}`;
}

export function generateOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashOtp(otp) {
  return crypto.createHash('sha256').update(String(otp).trim()).digest('hex');
}

/**
 * Store a SHA-256 hashed 6-digit verification OTP in Redis with TTL and resend cooldown.
 */
export async function storeEmailOtp(email, otp, ttlSeconds = OTP_TTL_SECONDS) {
  const client = getRedisClient();
  await ensureConnected(client);

  const hashed = hashOtp(otp);
  await client.set(otpKey(email), hashed, 'EX', ttlSeconds);
  await client.del(attemptsKey(email));
  await client.set(
    cooldownKey(email),
    '1',
    'EX',
    OTP_RESEND_COOLDOWN_SECONDS,
  );
  return { ttlSeconds };
}

/**
 * Return remaining resend cooldown in seconds (0 if allowed to resend).
 */
export async function getResendCooldown(email) {
  const client = getRedisClient();
  await ensureConnected(client);
  const ttl = await client.ttl(cooldownKey(email));
  return ttl > 0 ? ttl : 0;
}

/**
 * Verify a 6-digit OTP stored in Redis with constant-time hash comparison
 * and brute-force attempt tracking.
 */
export async function verifyEmailOtp(email, otp) {
  const client = getRedisClient();
  await ensureConnected(client);

  const key = otpKey(email);
  const attKey = attemptsKey(email);
  const storedHash = await client.get(key);

  if (!storedHash) {
    return { valid: false, reason: 'expired_or_missing' };
  }

  const attempts = parseInt((await client.get(attKey)) || '0', 10);
  if (attempts >= OTP_MAX_ATTEMPTS) {
    await client.del(key, attKey);
    return { valid: false, reason: 'too_many_attempts' };
  }

  const candidateHash = hashOtp(otp);
  const storedBuf = Buffer.from(storedHash, 'hex');
  const candidateBuf = Buffer.from(candidateHash, 'hex');

  const isMatch =
    storedBuf.length === candidateBuf.length &&
    crypto.timingSafeEqual(storedBuf, candidateBuf);

  if (!isMatch) {
    const nextAttempts = await client.incr(attKey);
    await client.expire(attKey, OTP_TTL_SECONDS);
    if (nextAttempts >= OTP_MAX_ATTEMPTS) {
      await client.del(key);
      return { valid: false, reason: 'too_many_attempts' };
    }
    return {
      valid: false,
      reason: 'invalid_otp',
      remainingAttempts: OTP_MAX_ATTEMPTS - nextAttempts,
    };
  }

  await client.del(key, attKey, cooldownKey(email));
  return { valid: true };
}
