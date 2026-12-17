import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { jest } from '@jest/globals';
import {
  generateBase32Secret,
  generateTotpForStep,
  getCurrentTotpStep,
  verifyTotp,
  buildOtpAuthUri,
  generateQrCodeDataUrl,
  encryptTotpSecret,
  decryptTotpSecret,
  generateRecoveryCodes,
  hashRecoveryCode,
  verifyRecoveryCode,
} from '../security/totp';
import { TwoFactorService } from './two-factor.service';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import {
  extractAuthPayload,
  getJwtSecret,
  getJwtIssuer,
  getJwtAudience,
  JWT_ALGORITHM,
} from './jwt-auth.guard';
import { createRateLimiter, resetRateLimiters } from '../security/rate-limit';
import { createCsrfMiddleware, CSRF_COOKIE_NAME } from '../security/csrf.middleware';
import { User, UserTwoFactor, UserRecoveryCode, RefreshToken } from '../database/models';
import * as orm from '../database/orm';
import * as pool from '../database/pool';

describe('Google Authenticator TOTP 2FA — Comprehensive Security & Flow Suite', () => {
  const originalEnv = { ...process.env };
  const userId = '11111111-1111-4111-8111-111111111111';
  let userPasswordHash;

  // In-memory DB tables for deterministic stateful unit/concurrency testing
  let dbUsers;
  let dbTwoFactor;
  let dbRecoveryCodes;

  beforeAll(async () => {
    userPasswordHash = await bcrypt.hash('StrongPass123!', 10);
  });

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    process.env.TOTP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
    process.env.TOTP_ISSUER = 'Resonance';
    process.env.SKIP_EMAIL_VERIFICATION = 'true';
    TwoFactorService.clearChallengeStore();
    resetRateLimiters();

    dbUsers = new Map([
      [
        userId,
        {
          id: userId,
          username: 'alice',
          email: 'alice@example.com',
          password: userPasswordHash,
          role: 'listener',
          is_verified: true,
          is_premium: false,
        },
      ],
    ]);
    dbTwoFactor = new Map();
    dbRecoveryCodes = [];

    jest.spyOn(orm, 'withOrmTransaction').mockImplementation(async (fn) => fn({}));

    jest.spyOn(User, 'findByPk').mockImplementation(async (id) => dbUsers.get(id) || null);

    jest.spyOn(UserTwoFactor, 'findByPk').mockImplementation(async (id) => {
      const row = dbTwoFactor.get(id);
      return row ? { ...row } : null;
    });

    jest.spyOn(UserTwoFactor, 'create').mockImplementation(async (values) => {
      const row = { ...values };
      dbTwoFactor.set(values.user_id, row);
      return { ...row };
    });

    jest.spyOn(UserTwoFactor, 'update').mockImplementation(async (values, options = {}) => {
      const where = options.where || {};
      const row = dbTwoFactor.get(where.user_id);
      if (!row) return [0];

      if (where.two_factor_enabled !== undefined && row.two_factor_enabled !== where.two_factor_enabled) {
        return [0];
      }
      if (
        where.two_factor_pending_secret_encrypted !== undefined &&
        row.two_factor_pending_secret_encrypted !== where.two_factor_pending_secret_encrypted
      ) {
        return [0];
      }
      // Atomic replay guard check on [Op.or]
      const orClauses = where[orm.Op.or];
      if (Array.isArray(orClauses)) {
        const currentStep = row.two_factor_last_used_step;
        const allowed = orClauses.some((clause) => {
          if (clause.two_factor_last_used_step?.[orm.Op.is] === null) {
            return currentStep === null || currentStep === undefined;
          }
          if (clause.two_factor_last_used_step?.[orm.Op.lt] !== undefined) {
            return (
              currentStep !== null &&
              currentStep !== undefined &&
              Number(currentStep) < Number(clause.two_factor_last_used_step[orm.Op.lt])
            );
          }
          return false;
        });
        if (!allowed) return [0];
      }

      Object.assign(row, values);
      dbTwoFactor.set(where.user_id, row);
      return [1];
    });

    jest.spyOn(UserTwoFactor, 'destroy').mockImplementation(async ({ where }) => {
      return dbTwoFactor.delete(where.user_id) ? 1 : 0;
    });

    jest.spyOn(UserRecoveryCode, 'destroy').mockImplementation(async ({ where }) => {
      const before = dbRecoveryCodes.length;
      dbRecoveryCodes = dbRecoveryCodes.filter((r) => r.user_id !== where.user_id);
      return before - dbRecoveryCodes.length;
    });

    jest.spyOn(UserRecoveryCode, 'bulkCreate').mockImplementation(async (rows) => {
      const created = rows.map((r) => ({
        id: crypto.randomUUID(),
        user_id: r.user_id,
        code_hash: r.code_hash,
        used_at: null,
        created_at: new Date(),
      }));
      dbRecoveryCodes.push(...created);
      return created;
    });

    jest.spyOn(UserRecoveryCode, 'findAll').mockImplementation(async ({ where }) => {
      return dbRecoveryCodes.filter(
        (r) =>
          r.user_id === where.user_id &&
          (where.used_at?.[orm.Op.is] === null ? r.used_at === null : true),
      );
    });

    jest.spyOn(UserRecoveryCode, 'count').mockImplementation(async ({ where }) => {
      return dbRecoveryCodes.filter(
        (r) =>
          r.user_id === where.user_id &&
          (where.used_at?.[orm.Op.is] === null ? r.used_at === null : true),
      ).length;
    });

    jest.spyOn(UserRecoveryCode, 'update').mockImplementation(async (values, { where }) => {
      const row = dbRecoveryCodes.find(
        (r) =>
          r.id === where.id &&
          (where.used_at?.[orm.Op.is] === null ? r.used_at === null : true),
      );
      if (!row) return [0];
      Object.assign(row, values);
      return [1];
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  // ---------------------------------------------------------------------------
  // 1. TOTP Algorithm (RFC 6238 / RFC 4226), Drift, Expiry & QR Code
  // ---------------------------------------------------------------------------
  describe('1. TOTP Cryptography, Clock Drift & Provisioning', () => {
    it('generates cryptographically random unique 160-bit Base32 secrets', () => {
      const s1 = generateBase32Secret(20);
      const s2 = generateBase32Secret(20);
      expect(s1).toMatch(/^[A-Z2-7]{32}$/);
      expect(s2).toMatch(/^[A-Z2-7]{32}$/);
      expect(s1).not.toBe(s2);
    });

    it('matches RFC 6238 SHA-1 test vector (59s -> 287082, 1111111109s -> 081804)', () => {
      // RFC 6238 Appendix B SHA1 seed = ASCII "12345678901234567890" -> Base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
      const rfcSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
      expect(generateTotpForStep(rfcSecret, Math.floor(59 / 30))).toBe('287082');
      expect(generateTotpForStep(rfcSecret, Math.floor(1111111109 / 30))).toBe('081804');
    });

    it('accepts valid codes within +/-1 step clock drift and rejects expired or invalid codes', () => {
      const secret = generateBase32Secret(20);
      const nowMs = 1750000000000;
      const step = getCurrentTotpStep(nowMs);

      const prevCode = generateTotpForStep(secret, step - 1);
      const currCode = generateTotpForStep(secret, step);
      const nextCode = generateTotpForStep(secret, step + 1);
      const expiredCode = generateTotpForStep(secret, step - 2);
      const tooFutureCode = generateTotpForStep(secret, step + 2);

      expect(verifyTotp(secret, prevCode, { nowMs, window: 1 }).valid).toBe(true);
      expect(verifyTotp(secret, currCode, { nowMs, window: 1 }).valid).toBe(true);
      expect(verifyTotp(secret, nextCode, { nowMs, window: 1 }).valid).toBe(true);
      expect(verifyTotp(secret, expiredCode, { nowMs, window: 1 }).valid).toBe(false);
      expect(verifyTotp(secret, tooFutureCode, { nowMs, window: 1 }).valid).toBe(false);
      expect(verifyTotp(secret, 'abcdef', { nowMs, window: 1 }).valid).toBe(false);
      expect(verifyTotp(secret, '12345', { nowMs, window: 1 }).valid).toBe(false);
    });

    it('generates standard otpauth://totp/ URI and local PNG data URL QR code (never external API)', async () => {
      const secret = generateBase32Secret(20);
      const uri = buildOtpAuthUri({
        secret,
        accountName: 'alice@example.com',
        issuer: 'Resonance',
      });
      expect(uri).toMatch(/^otpauth:\/\/totp\//);
      expect(uri).toContain(`secret=${secret}`);
      expect(uri).toContain('issuer=Resonance');
      expect(uri).toContain('algorithm=SHA1');
      expect(uri).toContain('digits=6');
      expect(uri).toContain('period=30');

      const qrDataUrl = await generateQrCodeDataUrl(uri);
      expect(qrDataUrl).toMatch(/^data:image\/png;base64,/);
      expect(qrDataUrl).not.toContain('qrserver.com');
    });

    it('encrypts secrets with AES-256-GCM and fails closed in production if key is missing', () => {
      const secret = generateBase32Secret(20);
      const enc = encryptTotpSecret(secret);
      expect(enc.startsWith('v1:')).toBe(true);
      expect(enc).not.toContain(secret);
      expect(decryptTotpSecret(enc)).toBe(secret);

      process.env.NODE_ENV = 'production';
      delete process.env.TOTP_ENCRYPTION_KEY;
      expect(() => encryptTotpSecret(secret)).toThrow(/TOTP_ENCRYPTION_KEY/);
    });
  });

  // ---------------------------------------------------------------------------
  // 2. Enable 2FA Flow, Replay Prevention & Concurrent Verification
  // ---------------------------------------------------------------------------
  describe('2. Setup Flow, Replay Prevention & Concurrency', () => {
    it('stores pending secret without activating 2FA until verified, then activates and returns 10 recovery codes once', async () => {
      const svc = new TwoFactorService();

      const setup = await svc.beginSetup(userId);
      expect(setup.secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(setup.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
      expect(setup.otpauthUri).toContain('otpauth://totp/');

      // Must NOT be enabled before verification
      expect(await svc.isEnabled(userId)).toBe(false);
      const storedBefore = dbTwoFactor.get(userId);
      expect(storedBefore.two_factor_enabled).toBe(false);
      expect(storedBefore.two_factor_secret_encrypted).toBeNull();
      expect(storedBefore.two_factor_pending_secret_encrypted).toBeTruthy();
      expect(storedBefore.two_factor_pending_secret_encrypted).not.toContain(setup.secret);

      // Failed setup attempt with wrong code keeps 2FA disabled
      await expect(svc.verifyAndEnable(userId, '000000')).rejects.toThrow(/Invalid/i);
      expect(await svc.isEnabled(userId)).toBe(false);

      // Valid code activates 2FA and returns 10 recovery codes
      const step = getCurrentTotpStep();
      const validCode = generateTotpForStep(setup.secret, step);
      const enabledRes = await svc.verifyAndEnable(userId, validCode);
      expect(enabledRes.enabled).toBe(true);
      expect(enabledRes.recoveryCodes).toHaveLength(10);

      // Pending secret cleared, secret encrypted, never exposed in status
      const storedAfter = dbTwoFactor.get(userId);
      expect(storedAfter.two_factor_enabled).toBe(true);
      expect(storedAfter.two_factor_pending_secret_encrypted).toBeNull();
      expect(storedAfter.two_factor_secret_encrypted).toBeTruthy();

      const status = await svc.getStatus(userId);
      expect(status.enabled).toBe(true);
      expect(status.remainingRecoveryCodes).toBe(10);
      expect(JSON.stringify(status)).not.toContain(setup.secret);

      // Re-running beginSetup while enabled must be rejected (prevents MFA overwrite/disable bypass)
      await expect(svc.beginSetup(userId)).rejects.toThrow(/already enabled/i);
    });

    it('blocks OTP replay and ensures concurrent OTP verification consumes a code only once', async () => {
      const svc = new TwoFactorService();
      const setup = await svc.beginSetup(userId);
      const baseStep = getCurrentTotpStep() - 1;
      const setupCode = generateTotpForStep(setup.secret, baseStep);
      await svc.verifyAndEnable(userId, setupCode);

      // Next step code
      const nextStep = baseStep + 1;
      const liveCode = generateTotpForStep(setup.secret, nextStep);

      // Fire 2 concurrent verifications with the exact same OTP code
      const results = await Promise.allSettled([
        svc.verifySecondFactor(userId, { code: liveCode }),
        svc.verifySecondFactor(userId, { code: liveCode }),
      ]);
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      // Subsequent replay also rejected
      await expect(svc.verifySecondFactor(userId, { code: liveCode })).rejects.toThrow();
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Recovery Codes & Disabling 2FA
  // ---------------------------------------------------------------------------
  describe('3. Recovery Codes (Single-Use, Regeneration) & Disabling 2FA', () => {
    it('enforces single-use recovery codes, concurrent safety, and never logs the code', async () => {
      const svc = new TwoFactorService();
      const setup = await svc.beginSetup(userId);
      const code = generateTotpForStep(setup.secret, getCurrentTotpStep());
      const { recoveryCodes } = await svc.verifyAndEnable(userId, code);
      expect(recoveryCodes).toHaveLength(10);

      // Stored hashes must never contain plaintext recovery codes
      for (const row of dbRecoveryCodes) {
        expect(row.code_hash.startsWith('scrypt:')).toBe(true);
        expect(recoveryCodes).not.toContain(row.code_hash);
      }

      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const targetCode = recoveryCodes[0];

      // Concurrent verification of the same recovery code: only 1 succeeds
      const results = await Promise.allSettled([
        svc.verifySecondFactor(userId, { recoveryCode: targetCode }),
        svc.verifySecondFactor(userId, { recoveryCode: targetCode }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);

      // Log must NOT contain the actual recovery code
      const loggedText = warnSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(loggedText).toContain('2fa_recovery_code_used');
      expect(loggedText).not.toContain(targetCode);

      // Reusing consumed recovery code fails
      await expect(
        svc.verifySecondFactor(userId, { recoveryCode: targetCode }),
      ).rejects.toThrow(/Invalid/i);
    });

    it('regenerates 10 recovery codes with reauthentication and invalidates all previous codes', async () => {
      const svc = new TwoFactorService();
      const setup = await svc.beginSetup(userId);
      const step0 = getCurrentTotpStep() - 1;
      const { recoveryCodes: oldCodes } = await svc.verifyAndEnable(
        userId,
        generateTotpForStep(setup.secret, step0),
      );

      // Wrong password rejected
      const step1 = step0 + 1;
      await expect(
        svc.regenerateRecoveryCodes(userId, {
          password: 'WrongPassword!',
          code: generateTotpForStep(setup.secret, step1),
        }),
      ).rejects.toThrow(/Incorrect password/i);

      // Valid password + TOTP succeeds
      const regen = await svc.regenerateRecoveryCodes(userId, {
        password: 'StrongPass123!',
        code: generateTotpForStep(setup.secret, step1),
      });
      expect(regen.recoveryCodes).toHaveLength(10);

      // Old codes are invalidated
      await expect(
        svc.verifySecondFactor(userId, { recoveryCode: oldCodes[0] }),
      ).rejects.toThrow(/Invalid/i);

      // New code works
      const ok = await svc.verifySecondFactor(userId, {
        recoveryCode: regen.recoveryCodes[0],
      });
      expect(ok.method).toBe('recovery_code');
    });

    it('requires password and current TOTP to disable 2FA', async () => {
      const svc = new TwoFactorService();
      const setup = await svc.beginSetup(userId);
      const step0 = getCurrentTotpStep() - 1;
      await svc.verifyAndEnable(userId, generateTotpForStep(setup.secret, step0));

      // Missing password rejected
      await expect(
        svc.disable(userId, { code: generateTotpForStep(setup.secret, step0 + 1) }),
      ).rejects.toThrow(/password/i);

      // Invalid OTP rejected
      await expect(
        svc.disable(userId, { password: 'StrongPass123!', code: '000000' }),
      ).rejects.toThrow();

      // Valid password + TOTP disables 2FA and clears recovery codes
      const disabled = await svc.disable(userId, {
        password: 'StrongPass123!',
        code: generateTotpForStep(setup.secret, step0 + 1),
      });
      expect(disabled.disabled).toBe(true);
      expect(await svc.isEnabled(userId)).toBe(false);
      expect(dbRecoveryCodes).toHaveLength(0);
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Password Login + Google OAuth Login + Challenge Expiration & Bypass Audit
  // ---------------------------------------------------------------------------
  describe('4. Password & Google OAuth MFA Integration and Bypass Prevention', () => {
    it('enforces MFA on password login, rejects expired/exhausted/replayed challenges, and blocks MFA token misuse', async () => {
      const twoFactorService = new TwoFactorService();
      const sessionService = {
        createSession: jest.fn().mockResolvedValue({ id: 's1', family_id: 'f1' }),
      };
      const authService = new AuthService(twoFactorService, sessionService);

      // Mock Sequelize models for signin user lookup & refresh token insert
      jest.spyOn(User, 'findOne').mockImplementation(async ({ where }) => {
        if (where?.username === 'alice') return dbUsers.get(userId);
        return null;
      });
      jest.spyOn(RefreshToken, 'create').mockResolvedValue({});

      // Enable 2FA for Alice
      const setup = await twoFactorService.beginSetup(userId);
      const step0 = getCurrentTotpStep() - 1;
      const { recoveryCodes } = await twoFactorService.verifyAndEnable(
        userId,
        generateTotpForStep(setup.secret, step0),
      );

      // Password signin MUST NOT return access_token or refresh_token
      const signinRes = await authService.signin('alice', 'StrongPass123!');
      expect(signinRes.requires_two_factor).toBe(true);
      expect(signinRes.mfa_token).toBeTruthy();
      expect(signinRes.access_token).toBeUndefined();
      expect(signinRes.refresh_token).toBeUndefined();

      // MFA bypass attempt #1: using mfa_token on protected endpoint (extractAuthPayload) -> null
      expect(
        extractAuthPayload({ headers: { authorization: `Bearer ${signinRes.mfa_token}` } }),
      ).toBeNull();

      // MFA bypass attempt #2: using an mfa_challenge JWT on /auth/refresh -> 401
      const decodedChallenge = jwt.decode(signinRes.mfa_token);
      expect(decodedChallenge?.type).toBe('mfa_challenge');
      const challengePayloadJwt = jwt.sign(
        { sub: decodedChallenge.sub, type: 'mfa_challenge', jti: decodedChallenge.jti },
        getJwtSecret(),
        {
          algorithm: JWT_ALGORITHM,
          issuer: getJwtIssuer(),
          audience: getJwtAudience(),
          expiresIn: '5m',
        },
      );
      await expect(authService.refresh(challengePayloadJwt)).rejects.toThrow(
        /Invalid refresh token/i,
      );

      // Complete login with valid TOTP
      const liveCode = generateTotpForStep(setup.secret, step0 + 1);
      const finalSession = await authService.completeTwoFactorLogin(
        signinRes.mfa_token,
        { code: liveCode, requireMethod: 'totp' },
      );
      expect(finalSession.access_token).toBeTruthy();
      expect(finalSession.refresh_token).toBeTruthy();

      // Replaying the same MFA challenge token after consumption MUST fail
      await expect(
        authService.completeTwoFactorLogin(signinRes.mfa_token, {
          recoveryCode: recoveryCodes[0],
          requireMethod: 'recovery',
        }),
      ).rejects.toThrow(/Invalid or expired 2FA challenge/i);

      // Expired MFA challenge token MUST fail
      const expiredToken = jwt.sign(
        { sub: userId, jti: crypto.randomUUID(), type: 'mfa_challenge' },
        getJwtSecret(),
        {
          algorithm: JWT_ALGORITHM,
          expiresIn: '-10s',
          issuer: getJwtIssuer(),
          audience: getJwtAudience(),
        },
      );
      await expect(
        twoFactorService.verifyAndConsumeMfaChallenge(expiredToken, { code: '123456' }),
      ).rejects.toThrow(/expired/i);

      // Failed attempts limit (5 failures -> 429 & challenge destroyed)
      const secondSignin = await authService.signin('alice', 'StrongPass123!');
      for (let i = 0; i < 4; i++) {
        await expect(
          authService.completeTwoFactorLogin(secondSignin.mfa_token, {
            code: '000000',
            requireMethod: 'totp',
          }),
        ).rejects.toThrow();
      }
      await expect(
        authService.completeTwoFactorLogin(secondSignin.mfa_token, {
          code: '000000',
          requireMethod: 'totp',
        }),
      ).rejects.toThrow(/Too many failed/i);
    });

    it('enforces MFA on Google OAuth callback and NEVER bypasses 2FA via OAuth', async () => {
      const twoFactorService = new TwoFactorService();
      const sessionService = {
        createSession: jest.fn().mockResolvedValue({ id: 's2', family_id: 'f2' }),
      };
      const authService = new AuthService(twoFactorService, sessionService);
      const oauthService = {
        handleCallback: jest.fn().mockResolvedValue({
          mode: 'login',
          user: dbUsers.get(userId),
        }),
      };

      jest.spyOn(RefreshToken, 'create').mockResolvedValue({});

      const controller = new AuthController(
        authService,
        {},
        twoFactorService,
        oauthService,
        { verify: jest.fn() },
      );

      // Enable 2FA for Alice
      const setup = await twoFactorService.beginSetup(userId);
      const step0 = getCurrentTotpStep() - 1;
      await twoFactorService.verifyAndEnable(
        userId,
        generateTotpForStep(setup.secret, step0),
      );

      // Simulate Google OAuth callback
      const cookiesSet = {};
      let redirectedTo = null;
      const mockRes = {
        cookie: jest.fn((name, val) => { cookiesSet[name] = val; }),
        clearCookie: jest.fn(),
        redirect: jest.fn((url) => { redirectedTo = url; return url; }),
      };

      await controller.googleCallback(
        { code: 'google-auth-code', state: 'valid-state' },
        { headers: {}, socket: { remoteAddress: '127.0.0.1' } },
        mockRes,
      );

      // CRITICAL: No access_token or refresh_token issued!
      expect(cookiesSet.access_token).toBeUndefined();
      expect(cookiesSet.refresh_token).toBeUndefined();
      expect(cookiesSet.mfa_challenge).toBeTruthy();
      expect(redirectedTo).toContain('/signin?mfa_required=1&provider=google');

      // Completing POST /auth/2fa/verify with the mfa_challenge cookie issues final tokens!
      const verifyCookies = {};
      const verifyRes = {
        cookie: jest.fn((name, val) => { verifyCookies[name] = val; }),
        clearCookie: jest.fn(),
      };
      const liveCode = generateTotpForStep(setup.secret, step0 + 1);
      const verified = await controller.verifyTwoFactorTotp(
        {
          cookies: { mfa_challenge: cookiesSet.mfa_challenge },
          headers: {},
          socket: { remoteAddress: '127.0.0.1' },
        },
        { code: liveCode },
        verifyRes,
      );

      expect(verified.access_token).toBeTruthy();
      expect(verified.refresh_token).toBeTruthy();
      expect(verifyCookies.access_token).toBe(verified.access_token);
      expect(verifyCookies.refresh_token).toBe(verified.refresh_token);
      expect(verifyRes.clearCookie).toHaveBeenCalledWith('mfa_challenge', expect.any(Object));
    });
  });

  // ---------------------------------------------------------------------------
  // 5. Rate Limiting, Unauthorized Access & CSRF Protection
  // ---------------------------------------------------------------------------
  describe('5. Rate Limiting, Unauthorized Access & CSRF Protection', () => {
    it('enforces strict rate limiting on 2FA verification endpoints', () => {
      process.env.DISABLE_RATE_LIMIT = 'false';
      const limiter = createRateLimiter({
        name: 'auth-2fa-test',
        windowMs: 60_000,
        max: 3,
      });

      const makeRes = () => {
        const res = { statusCode: 200, headers: {}, body: null };
        res.setHeader = (k, v) => { res.headers[k] = v; };
        res.status = (c) => { res.statusCode = c; return res; };
        res.json = (b) => { res.body = b; return res; };
        return res;
      };

      const req = {
        method: 'POST',
        url: '/auth/2fa/verify',
        headers: {},
        body: { mfaToken: 'eyJhbGciOiJIUzI1NiJ9.dummy-challenge-token-1234567890' },
        socket: { remoteAddress: '203.0.113.99' },
      };

      let allowed = 0;
      limiter(req, makeRes(), () => allowed++);
      limiter(req, makeRes(), () => allowed++);
      limiter(req, makeRes(), () => allowed++);
      const blocked = makeRes();
      limiter(req, blocked, () => allowed++);

      expect(allowed).toBe(3);
      expect(blocked.statusCode).toBe(429);
      expect(Number(blocked.headers['Retry-After'])).toBeGreaterThan(0);
    });

    it('rejects unauthorized access to protected 2FA endpoints and enforces CSRF on cookie mutations', async () => {
      const controller = new AuthController(
        new AuthService(new TwoFactorService()),
        {},
        new TwoFactorService(),
      );

      const unauthReq = { headers: {}, cookies: {}, method: 'POST', url: '/auth/2fa/setup' };
      await expect(controller.getTwoFactorStatus(unauthReq)).rejects.toThrow(/Authentication required/i);
      await expect(controller.beginTwoFactorSetup(unauthReq)).rejects.toThrow(/Authentication required/i);
      await expect(controller.verifyTwoFactorSetup(unauthReq, { code: '123456' })).rejects.toThrow(/Authentication required/i);
      await expect(controller.disableTwoFactor(unauthReq, {})).rejects.toThrow(/Authentication required/i);
      await expect(controller.regenerateRecoveryCodesCanonical(unauthReq, {})).rejects.toThrow(/Authentication required/i);

      // CSRF protection on cookie-authenticated /auth/2fa/setup
      const csrf = createCsrfMiddleware();
      const csrfBlocked = { statusCode: 200, body: null };
      csrfBlocked.status = (c) => { csrfBlocked.statusCode = c; return csrfBlocked; };
      csrfBlocked.json = (b) => { csrfBlocked.body = b; return csrfBlocked; };

      let passed = false;
      csrf(
        {
          method: 'POST',
          url: '/auth/2fa/setup',
          cookies: { access_token: 'cookie-jwt', [CSRF_COOKIE_NAME]: 'csrf-abc-123' },
          headers: {},
        },
        csrfBlocked,
        () => { passed = true; },
      );
      expect(passed).toBe(false);
      expect(csrfBlocked.statusCode).toBe(403);
    });
  });
});
