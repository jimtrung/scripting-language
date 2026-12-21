import crypto from 'crypto';
import { HttpException, HttpStatus } from '@nestjs/common';
import { CaptchaService, resetCaptchaMemoryStore } from './captcha.service';
import { createRateLimiter, resetRateLimiters } from './rate-limit';
import { AuthController } from '../auth/auth.controller';
import { SearchController } from '../search/search.controller';
import { PaymentController } from '../premium/payment.controller';

function makeToken(prefix = 'tok') {
  return `${prefix}-${crypto.randomBytes(12).toString('hex')}`;
}

function mockSiteverifyResponse(payload, { ok = true, status = 200 } = {}) {
  return jest.spyOn(global, 'fetch').mockResolvedValue({
    ok,
    status,
    json: async () => payload,
  });
}

describe('Cloudflare Turnstile Integration & Security Suite', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      TURNSTILE_ENABLED: 'true',
      TURNSTILE_SITE_KEY: '0x4AAAAAAG6FJtuK5DslIr8q',
      TURNSTILE_SECRET_KEY: 'test-turnstile-secret-key',
      TURNSTILE_EXPECTED_HOSTNAME: 'jimtrung.xyz,www.jimtrung.xyz',
    };
    resetCaptchaMemoryStore();
    resetRateLimiters();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
    resetCaptchaMemoryStore();
    resetRateLimiters();
  });

  it('verifies a valid Turnstile token with hostname, action, and fresh challenge_ts', async () => {
    const svc = new CaptchaService();
    const fetchMock = mockSiteverifyResponse({
      success: true,
      hostname: 'jimtrung.xyz',
      action: 'signup',
      challenge_ts: new Date().toISOString(),
    });

    const token = makeToken('valid');
    const result = await svc.verify(token, {
      remoteIp: '203.0.113.10',
      expectedAction: 'signup',
      idempotencyKey: 'req-12345678',
    });

    expect(result).toEqual({ verified: true, provider: 'turnstile' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(init.body).toContain('secret=test-turnstile-secret-key');
    expect(init.body).toContain(`response=${token}`);
    expect(init.body).toContain('idempotency_key=req-12345678');
  });

  it('rejects an invalid Turnstile token', async () => {
    const svc = new CaptchaService();
    mockSiteverifyResponse({
      success: false,
      'error-codes': ['invalid-input-response'],
    });

    await expect(
      svc.verify(makeToken('invalid'), { remoteIp: '203.0.113.10', expectedAction: 'signup' }),
    ).rejects.toThrow(/verification failed/i);
  });

  it('rejects an expired token (both Cloudflare timeout-or-duplicate and stale challenge_ts)', async () => {
    const svc = new CaptchaService();
    mockSiteverifyResponse({
      success: false,
      'error-codes': ['timeout-or-duplicate'],
    });

    await expect(
      svc.verify(makeToken('expired1'), { remoteIp: '203.0.113.10', expectedAction: 'signup' }),
    ).rejects.toThrow(/expired/i);

    jest.restoreAllMocks();
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    mockSiteverifyResponse({
      success: true,
      hostname: 'jimtrung.xyz',
      action: 'signup',
      challenge_ts: tenMinutesAgo,
    });

    await expect(
      svc.verify(makeToken('expired2'), { remoteIp: '203.0.113.10', expectedAction: 'signup' }),
    ).rejects.toThrow(/expired/i);
  });

  it('prevents single-use token reuse (replay protection)', async () => {
    const svc = new CaptchaService();
    mockSiteverifyResponse({
      success: true,
      hostname: 'jimtrung.xyz',
      action: 'signup',
      challenge_ts: new Date().toISOString(),
    });

    const token = makeToken('replay');
    await svc.verify(token, { remoteIp: '203.0.113.10', expectedAction: 'signup' });

    await expect(
      svc.verify(token, { remoteIp: '203.0.113.10', expectedAction: 'signup' }),
    ).rejects.toThrow(/already been used/i);
  });

  it('rejects missing, too-short, or oversized (>2048) tokens', async () => {
    const svc = new CaptchaService();
    await expect(svc.verify('', { remoteIp: '203.0.113.10' })).rejects.toThrow(/required/i);
    await expect(svc.verify('short', { remoteIp: '203.0.113.10' })).rejects.toThrow(/required/i);
    await expect(svc.verify('a'.repeat(2049), { remoteIp: '203.0.113.10' })).rejects.toThrow(
      /required/i,
    );
  });

  it('rejects hostname mismatch and action mismatch', async () => {
    const svc = new CaptchaService();
    mockSiteverifyResponse({
      success: true,
      hostname: 'evil.example.com',
      action: 'signup',
    });
    await expect(
      svc.verify(makeToken('badhost'), { remoteIp: '203.0.113.10', expectedAction: 'signup' }),
    ).rejects.toThrow(/hostname mismatch/i);

    jest.restoreAllMocks();
    mockSiteverifyResponse({
      success: true,
      hostname: 'jimtrung.xyz',
      action: 'forgot_password',
    });
    await expect(
      svc.verify(makeToken('badact'), { remoteIp: '203.0.113.10', expectedAction: 'signup' }),
    ).rejects.toThrow(/action mismatch/i);
  });

  it('fails securely (503) on Cloudflare verification timeout', async () => {
    const svc = new CaptchaService();
    const timeoutErr = new Error('The operation was aborted due to timeout');
    timeoutErr.name = 'TimeoutError';
    jest.spyOn(global, 'fetch').mockRejectedValue(timeoutErr);

    await expect(
      svc.verify(makeToken('timeout'), { remoteIp: '203.0.113.10', expectedAction: 'signup' }),
    ).rejects.toThrow(/temporarily unavailable/i);
  });

  it('blocks direct API requests without CAPTCHA on protected AuthController endpoints', async () => {
    const captchaService = new CaptchaService();
    const authService = {
      signup: jest.fn(),
      resendVerificationEmail: jest.fn(),
    };
    const controller = new AuthController(authService, {}, {}, {}, captchaService);

    await expect(
      controller.signup(
        { ip: '203.0.113.11', headers: {} },
        { username: 'alice', email: 'alice@example.com', password: 'Password123!' },
        {},
      ),
    ).rejects.toThrow(/CAPTCHA verification is required/i);
    expect(authService.signup).not.toHaveBeenCalled();

    await expect(
      controller.resendVerificationEmail(
        { ip: '203.0.113.11', headers: {} },
        { email: 'alice@example.com' },
      ),
    ).rejects.toThrow(/CAPTCHA verification is required/i);
    expect(authService.resendVerificationEmail).not.toHaveBeenCalled();
  });

  it('enforces login CAPTCHA only after 3 consecutive failed attempts and clears on success', async () => {
    const captchaService = new CaptchaService();
    const authService = {
      signin: jest.fn(),
    };
    const controller = new AuthController(authService, {}, {}, {}, captchaService);
    const req = { ip: '203.0.113.20', headers: {} };

    // First 3 failed login attempts do NOT require CAPTCHA before auth check
    authService.signin.mockRejectedValue(
      new HttpException('Invalid credentials', HttpStatus.UNAUTHORIZED),
    );
    for (let i = 1; i <= 3; i += 1) {
      let caught;
      try {
        await controller.signin(req, { username: 'bob', password: 'wrong' }, {});
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeDefined();
      if (i === 3) {
        expect(caught.getResponse()).toEqual(
          expect.objectContaining({ code: 'CAPTCHA_REQUIRED', captchaRequired: true }),
        );
      }
    }

    // 4th attempt without CAPTCHA token is rejected immediately (before authService.signin)
    authService.signin.mockClear();
    await expect(
      controller.signin(req, { username: 'bob', password: 'correct' }, {}),
    ).rejects.toThrow(/CAPTCHA verification is required/i);
    expect(authService.signin).not.toHaveBeenCalled();

    // 4th attempt WITH valid Turnstile token succeeds and clears failure count
    mockSiteverifyResponse({
      success: true,
      hostname: 'jimtrung.xyz',
      action: 'login',
      challenge_ts: new Date().toISOString(),
    });
    authService.signin.mockResolvedValue({ access_token: 'jwt-ok', refresh_token: 'ref-ok' });

    const ok = await controller.signin(
      req,
      { username: 'bob', password: 'correct', captchaToken: makeToken('loginok') },
      {},
    );
    expect(ok.access_token).toBe('jwt-ok');
    expect(await captchaService.isLoginCaptchaRequired('bob', '203.0.113.20')).toBe(false);
  });

  it('allows normal search traffic without challenge, then requires CAPTCHA on excessive bursts', async () => {
    const captchaService = new CaptchaService();
    const searchService = { search: jest.fn().mockResolvedValue({ tracks: [] }) };
    const controller = new SearchController(searchService, captchaService);
    const req = { ip: '203.0.113.30', headers: {} };

    // Normal usage (<= 25 requests / 60s) passes without CAPTCHA
    for (let i = 0; i < 25; i += 1) {
      await controller.search('lofi', '', req);
    }
    expect(searchService.search).toHaveBeenCalledTimes(25);

    // 26th request triggers conditional CAPTCHA requirement
    await expect(controller.search('lofi', '', req)).rejects.toThrow(
      /CAPTCHA verification is required/i,
    );
  });

  it('applies rate limiting independently of CAPTCHA', async () => {
    const limiter = createRateLimiter({
      name: 'turnstile-coexist-test',
      windowMs: 60_000,
      max: 2,
      message: 'Too many requests',
    });

    const invoke = () =>
      new Promise((resolve) => {
        const res = {
          statusCode: 200,
          headers: {},
          setHeader(k, v) {
            this.headers[k] = v;
          },
          status(code) {
            this.statusCode = code;
            return this;
          },
          json(body) {
            resolve({ statusCode: this.statusCode, body });
          },
        };
        limiter({ ip: '203.0.113.40', headers: {}, body: { captchaToken: 'ignored' } }, res, () => {
          resolve({ statusCode: 200, nextCalled: true });
        });
      });

    expect((await invoke()).nextCalled).toBe(true);
    expect((await invoke()).nextCalled).toBe(true);
    const blocked = await invoke();
    expect(blocked.statusCode).toBe(429);
  });
});
