import {
  generateOtp,
  hashOtp,
  storeEmailOtp,
  verifyEmailOtp,
  getResendCooldown,
  setRedisClient,
  OTP_MAX_ATTEMPTS,
} from './otp-store';

function createInMemoryRedisMock() {
  const store = new Map();
  const ttls = new Map();
  return {
    status: 'ready',
    async ping() {
      return 'PONG';
    },
    async set(key, value, mode, ttl) {
      store.set(key, String(value));
      if (mode === 'EX' && typeof ttl === 'number') {
        ttls.set(key, ttl);
      }
      return 'OK';
    },
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async del(...keys) {
      let count = 0;
      for (const k of keys) {
        if (store.delete(k)) count += 1;
        ttls.delete(k);
      }
      return count;
    },
    async incr(key) {
      const next = parseInt(store.get(key) || '0', 10) + 1;
      store.set(key, String(next));
      return next;
    },
    async expire(key, ttl) {
      ttls.set(key, ttl);
      return 1;
    },
    async ttl(key) {
      return ttls.has(key) ? ttls.get(key) : -2;
    },
    _store: store,
  };
}

describe('Redis Email OTP Store', () => {
  let mockRedis;

  beforeEach(() => {
    mockRedis = createInMemoryRedisMock();
    setRedisClient(mockRedis);
  });

  afterAll(() => {
    setRedisClient(null);
  });

  it('generates 6-digit numeric OTPs and stores SHA-256 hash in Redis', async () => {
    const otp = generateOtp();
    expect(otp).toMatch(/^\d{6}$/);

    await storeEmailOtp('Alice@Example.com', otp);
    const stored = mockRedis._store.get('otp:verify:alice@example.com');
    expect(stored).toBe(hashOtp(otp));
    expect(stored).not.toBe(otp); // Never stored in plaintext

    expect(await getResendCooldown('alice@example.com')).toBe(60);
  });

  it('verifies a valid OTP once and deletes it from Redis', async () => {
    const otp = '482913';
    await storeEmailOtp('bob@example.com', otp);

    const first = await verifyEmailOtp('BOB@example.com', otp);
    expect(first).toEqual({ valid: true });

    // Reusing the same OTP must fail
    const replay = await verifyEmailOtp('bob@example.com', otp);
    expect(replay.valid).toBe(false);
    expect(replay.reason).toBe('expired_or_missing');
  });

  it('tracks failed attempts and invalidates OTP after max attempts', async () => {
    await storeEmailOtp('carol@example.com', '123456');

    for (let i = 1; i < OTP_MAX_ATTEMPTS; i += 1) {
      const res = await verifyEmailOtp('carol@example.com', '000000');
      expect(res.valid).toBe(false);
      expect(res.reason).toBe('invalid_otp');
    }

    const locked = await verifyEmailOtp('carol@example.com', '000000');
    expect(locked.valid).toBe(false);
    expect(locked.reason).toBe('too_many_attempts');

    // Even the real OTP is now invalidated
    const afterLock = await verifyEmailOtp('carol@example.com', '123456');
    expect(afterLock.valid).toBe(false);
  });
});
