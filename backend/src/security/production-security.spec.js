import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import {
  generateBase32Secret,
  generateTotpForStep,
  getCurrentTotpStep,
  verifyTotp,
  buildOtpAuthUri,
  encryptTotpSecret,
  decryptTotpSecret,
  generateRecoveryCodes,
  hashRecoveryCode,
  verifyRecoveryCode,
} from './totp';
import { generatePkcePair, verifyGoogleIdToken } from '../auth/oauth.service';
import { getClientIp } from './security-logger';
import { createRateLimiter, resetRateLimiters } from './rate-limit';
import { createCsrfMiddleware, CSRF_COOKIE_NAME } from './csrf.middleware';
import { CaptchaService } from './captcha.service';
import {
  encryptBackupBuffer,
  decryptAndVerifyBackupBuffer,
  sha256Hex,
} from './backup.service';
import {
  buildS3SignedHeaders,
  computeGfsRetentionPruneList,
} from './s3-backup-client';
import {
  extractAuthPayload,
  getJwtSecret,
  getJwtIssuer,
  getJwtAudience,
  JWT_ALGORITHM,
} from '../auth/jwt-auth.guard';
import { REQUIRED_TABLES } from '../database/initialize';

function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

describe('Production Security Hardening Suite', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  // ---------------------------------------------------------------------------
  // 1. Two-Factor Authentication (TOTP, AES-256-GCM secrets, Recovery Codes)
  // ---------------------------------------------------------------------------
  describe('TOTP 2FA & Recovery Codes', () => {
    it('generates valid RFC 6238 TOTP codes and enforces replay protection via lastUsedStep', () => {
      const secret = generateBase32Secret(20);
      const now = 1700000000000;
      const step = getCurrentTotpStep(now);
      const code = generateTotpForStep(secret, step);
      expect(code).toMatch(/^\d{6}$/);

      const firstCheck = verifyTotp(secret, code, { nowMs: now });
      expect(firstCheck.valid).toBe(true);
      expect(firstCheck.matchedStep).toBe(step);

      // Replay within the same or older step MUST be rejected
      const replayCheck = verifyTotp(secret, code, {
        nowMs: now,
        lastUsedStep: firstCheck.matchedStep,
      });
      expect(replayCheck.valid).toBe(false);
    });

    it('builds standard otpauth:// URI for authenticator apps', () => {
      const uri = buildOtpAuthUri({
        secret: 'JBSWY3DPEHPK3PXP',
        accountName: 'user@example.com',
        issuer: 'Resonance',
      });
      expect(uri).toContain('otpauth://totp/');
      expect(uri).toContain('secret=JBSWY3DPEHPK3PXP');
      expect(uri).toContain('issuer=Resonance');
    });

    it('encrypts and decrypts TOTP secrets using AES-256-GCM and detects tampering', () => {
      process.env.TOTP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
      const secret = generateBase32Secret(20);
      const encrypted = encryptTotpSecret(secret);
      expect(encrypted).not.toContain(secret);
      expect(decryptTotpSecret(encrypted)).toBe(secret);

      // Tampering with ciphertext must fail GCM authentication
      const parts = encrypted.split(':');
      parts[2] = parts[2].slice(0, -2) + (parts[2].endsWith('00') ? 'ff' : '00');
      expect(() => decryptTotpSecret(parts.join(':'))).toThrow();
    });

    it('generates and verifies single-use scrypt-hashed recovery codes', () => {
      const codes = generateRecoveryCodes(8);
      expect(codes).toHaveLength(8);
      const hashed = hashRecoveryCode(codes[0]);
      expect(hashed).toContain(':');
      expect(verifyRecoveryCode(codes[0], hashed)).toBe(true);
      expect(verifyRecoveryCode(codes[0].toLowerCase().replace('-', ''), hashed)).toBe(true);
      expect(verifyRecoveryCode('WRONG-CODE', hashed)).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // 2. OAuth 2.0 / OIDC (PKCE S256 & RS256 JWKS ID Token Validation)
  // ---------------------------------------------------------------------------
  describe('OAuth 2.0 & OIDC Validation', () => {
    it('generates valid PKCE S256 verifier/challenge pairs', () => {
      const { verifier, challenge } = generatePkcePair();
      const expected = base64Url(
        crypto.createHash('sha256').update(verifier, 'ascii').digest(),
      );
      expect(challenge).toBe(expected);
    });

    it('verifies a valid RS256 Google OIDC ID token and rejects tampered/wrong-nonce/expired tokens', async () => {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
      });
      const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid-1' };

      const signToken = (payloadObj) => {
        const header = base64Url(JSON.stringify({ alg: 'RS256', kid: 'test-kid-1', typ: 'JWT' }));
        const payload = base64Url(JSON.stringify(payloadObj));
        const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey);
        return `${header}.${payload}.${base64Url(sig)}`;
      };

      const validClaims = {
        iss: 'https://accounts.google.com',
        aud: 'google-client-123',
        sub: 'google-user-999',
        email: 'alice@example.com',
        email_verified: true,
        nonce: 'nonce-abc',
        exp: Math.floor(Date.now() / 1000) + 3600,
      };

      const validJwt = signToken(validClaims);
      const verified = await verifyGoogleIdToken(validJwt, {
        expectedAudience: 'google-client-123',
        expectedNonce: 'nonce-abc',
        jwksOverride: [jwk],
      });
      expect(verified.sub).toBe('google-user-999');

      // Wrong nonce rejected
      await expect(
        verifyGoogleIdToken(validJwt, {
          expectedAudience: 'google-client-123',
          expectedNonce: 'wrong-nonce',
          jwksOverride: [jwk],
        }),
      ).rejects.toThrow();

      // Wrong audience rejected
      await expect(
        verifyGoogleIdToken(validJwt, {
          expectedAudience: 'other-client',
          expectedNonce: 'nonce-abc',
          jwksOverride: [jwk],
        }),
      ).rejects.toThrow();

      // Expired token rejected
      const expiredJwt = signToken({
        ...validClaims,
        exp: Math.floor(Date.now() / 1000) - 3600,
      });
      await expect(
        verifyGoogleIdToken(expiredJwt, {
          expectedAudience: 'google-client-123',
          expectedNonce: 'nonce-abc',
          jwksOverride: [jwk],
        }),
      ).rejects.toThrow();

      // Tampered signature rejected
      const tampered = validJwt.slice(0, -4) + 'AAAA';
      await expect(
        verifyGoogleIdToken(tampered, {
          expectedAudience: 'google-client-123',
          expectedNonce: 'nonce-abc',
          jwksOverride: [jwk],
        }),
      ).rejects.toThrow();
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Spoof-Resistant IP Extraction & Distributed Rate Limiting
  // ---------------------------------------------------------------------------
  describe('IP Spoofing Prevention & Rate Limiting', () => {
    it('ignores spoofed X-Forwarded-For from untrusted direct peers', () => {
      process.env.TRUSTED_PROXIES = '127.0.0.1,10.0.0.0/8';
      const spoofedReq = {
        socket: { remoteAddress: '203.0.113.55' },
        headers: { 'x-forwarded-for': '1.2.3.4' },
      };
      expect(getClientIp(spoofedReq)).toBe('203.0.113.55');
    });

    it('extracts rightmost untrusted IP from X-Forwarded-For when arriving from a trusted proxy', () => {
      process.env.TRUSTED_PROXIES = '127.0.0.1,172.16.0.0/12';
      const proxiedReq = {
        socket: { remoteAddress: '172.18.0.5' },
        headers: { 'x-forwarded-for': '9.9.9.9, 198.51.100.42, 127.0.0.1' },
      };
      expect(getClientIp(proxiedReq)).toBe('198.51.100.42');
    });

    it('returns 429 with Retry-After header when rate limit is exceeded', () => {
      process.env.DISABLE_RATE_LIMIT = 'false';
      const limiter = createRateLimiter({
        name: 'test-strict',
        windowMs: 60_000,
        max: 2,
      });

      const makeRes = () => {
        const headers = {};
        const res = {
          statusCode: 200,
          headers,
          body: null,
          setHeader: (k, v) => { headers[k] = v; },
          status: (code) => { res.statusCode = code; return res; },
          json: (b) => { res.body = b; return res; },
        };
        return res;
      };

      const req = {
        socket: { remoteAddress: '198.51.100.77' },
        headers: {},
        method: 'POST',
        url: '/auth/signin',
      };

      let nextCount = 0;
      limiter(req, makeRes(), () => nextCount++);
      limiter(req, makeRes(), () => nextCount++);
      expect(nextCount).toBe(2);

      const blockedRes = makeRes();
      limiter(req, blockedRes, () => nextCount++);
      expect(nextCount).toBe(2);
      expect(blockedRes.statusCode).toBe(429);
      expect(Number(blockedRes.headers['Retry-After'])).toBeGreaterThan(0);
    });

    it('rate limits per authenticated user rather than blocking other users on the same IP', () => {
      process.env.DISABLE_RATE_LIMIT = 'false';
      resetRateLimiters();
      const limiter = createRateLimiter({
        name: 'test-per-user',
        windowMs: 60_000,
        max: 2,
      });

      const makeRes = () => {
        const headers = {};
        const res = {
          statusCode: 200,
          headers,
          body: null,
          setHeader: (k, v) => { headers[k] = v; },
          status: (code) => { res.statusCode = code; return res; },
          json: (b) => { res.body = b; return res; },
        };
        return res;
      };

      const tokenA = jwt.sign(
        { sub: '11111111-1111-4111-8111-111111111111', role: 'listener', type: 'access' },
        getJwtSecret(),
        { algorithm: JWT_ALGORITHM, issuer: getJwtIssuer(), audience: getJwtAudience(), expiresIn: '1h' },
      );
      const tokenB = jwt.sign(
        { sub: '22222222-2222-4222-8222-222222222222', role: 'listener', type: 'access' },
        getJwtSecret(),
        { algorithm: JWT_ALGORITHM, issuer: getJwtIssuer(), audience: getJwtAudience(), expiresIn: '1h' },
      );

      const sharedIp = '198.51.100.88';
      const reqUserA = {
        socket: { remoteAddress: sharedIp },
        headers: { authorization: `Bearer ${tokenA}` },
        method: 'GET',
        url: '/track',
      };
      const reqUserB = {
        socket: { remoteAddress: sharedIp },
        headers: { authorization: `Bearer ${tokenB}` },
        method: 'GET',
        url: '/track',
      };

      let allowedA = 0;
      limiter(reqUserA, makeRes(), () => allowedA++);
      limiter(reqUserA, makeRes(), () => allowedA++);
      const blockedA = makeRes();
      limiter(reqUserA, blockedA, () => allowedA++);

      expect(allowedA).toBe(2);
      expect(blockedA.statusCode).toBe(429);

      // User B on the exact same IP is completely unaffected
      let allowedB = 0;
      const resB = makeRes();
      limiter(reqUserB, resB, () => allowedB++);
      expect(allowedB).toBe(1);
      expect(resB.statusCode).toBe(200);
    });
  });

  // ---------------------------------------------------------------------------
  // 4. CAPTCHA / Bot Protection
  // ---------------------------------------------------------------------------
  describe('CAPTCHA Verification', () => {
    it('skips when CAPTCHA_PROVIDER=none', async () => {
      process.env.CAPTCHA_PROVIDER = 'none';
      const svc = new CaptchaService();
      const res = await svc.verify('', { remoteIp: '1.2.3.4' });
      expect(res).toEqual({ verified: true, skipped: true });
    });

    it('verifies Turnstile tokens, rejects token replay, and fails secure when provider is unreachable', async () => {
      process.env.CAPTCHA_PROVIDER = 'turnstile';
      process.env.CAPTCHA_SECRET_KEY = 'turnstile-secret';
      process.env.CAPTCHA_EXPECTED_HOSTNAME = 'jimtrung.xyz';

      const svc = new CaptchaService();
      const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          hostname: 'jimtrung.xyz',
          action: 'signup',
        }),
      });

      const token = 'valid-turnstile-token-' + crypto.randomBytes(8).toString('hex');
      const ok = await svc.verify(token, {
        remoteIp: '203.0.113.10',
        expectedAction: 'signup',
      });
      expect(ok.verified).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Replaying the exact same token must be rejected
      await expect(
        svc.verify(token, { remoteIp: '203.0.113.10', expectedAction: 'signup' }),
      ).rejects.toThrow(/already been used/i);

      // Network failure must fail secure (503)
      fetchMock.mockRejectedValueOnce(new Error('network down'));
      const token2 = 'second-turnstile-token-' + crypto.randomBytes(8).toString('hex');
      await expect(
        svc.verify(token2, { remoteIp: '203.0.113.10', expectedAction: 'signup' }),
      ).rejects.toThrow(/unavailable/i);
    });
  });

  // ---------------------------------------------------------------------------
  // 5. Encrypted Database Backups (AES-256-GCM + SHA-256 Integrity)
  // ---------------------------------------------------------------------------
  describe('Encrypted Database Backups & Integrity Verification', () => {
    it('encrypts with AES-256-GCM, verifies SHA-256 checksums, and detects tampering', () => {
      process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
      const sqlDump = Buffer.from(
        '-- PostgreSQL database dump\nCREATE TABLE demo(id INT);\nINSERT INTO demo VALUES (1);\n',
        'utf8',
      );

      const enc = encryptBackupBuffer(sqlDump);
      expect(enc.plaintextSha256).toBe(sha256Hex(sqlDump));
      expect(enc.ciphertextSha256).toBe(sha256Hex(enc.ciphertext));
      expect(enc.ciphertext.equals(sqlDump)).toBe(false);

      // Valid decryption + integrity verification
      const restored = decryptAndVerifyBackupBuffer(enc.ciphertext, {
        expectedCiphertextSha256: enc.ciphertextSha256,
        expectedPlaintextSha256: enc.plaintextSha256,
        ivHex: enc.ivHex,
        authTagHex: enc.authTagHex,
      });
      expect(restored.plaintext.equals(sqlDump)).toBe(true);

      // Bit-flip tampering in ciphertext MUST fail SHA-256 check
      const tampered = Buffer.from(enc.ciphertext);
      tampered[tampered.length - 1] ^= 0xff;
      expect(() =>
        decryptAndVerifyBackupBuffer(tampered, {
          expectedCiphertextSha256: enc.ciphertextSha256,
          expectedPlaintextSha256: enc.plaintextSha256,
          ivHex: enc.ivHex,
          authTagHex: enc.authTagHex,
        }),
      ).toThrow(/SHA-256/i);

      // Even without expected SHA-256, AES-256-GCM auth tag MUST reject tampering
      expect(() =>
        decryptAndVerifyBackupBuffer(tampered, {
          ivHex: enc.ivHex,
          authTagHex: enc.authTagHex,
        }),
      ).toThrow(/authentication tag/i);
    });

    it('enforces GFS retention (daily/weekly/monthly) and signs S3 SigV4 remote backup requests', () => {
      const backups = [];
      const base = new Date('2026-12-10T02:00:00Z').getTime();
      for (let day = 0; day < 45; day++) {
        backups.push({
          id: `bk-${day}`,
          createdAt: new Date(base - day * 86400_000).toISOString(),
        });
      }
      const pruned = computeGfsRetentionPruneList(backups, {
        daily: 7,
        weekly: 4,
        monthly: 6,
      });
      expect(pruned.length).toBeGreaterThan(20);
      expect(pruned.some((b) => b.id === 'bk-0')).toBe(false);
      expect(pruned.some((b) => b.id === 'bk-6')).toBe(false);

      const signed = buildS3SignedHeaders({
        method: 'PUT',
        endpoint: 'https://r2.example.com',
        bucket: 'resonance-backups',
        key: 'postgres-backups/postgres_2026-12-10.dump.enc',
        accessKey: 'test-access-key',
        secretKey: 'test-secret-key',
      });
      expect(signed.headers.Authorization).toContain('AWS4-HMAC-SHA256');
      expect(signed.url).toBe(
        'https://r2.example.com/resonance-backups/postgres-backups/postgres_2026-12-10.dump.enc',
      );
    });
  });

  // ---------------------------------------------------------------------------
  // 6. Double-Submit Cookie CSRF & Strict JWT Claim Validation
  // ---------------------------------------------------------------------------
  describe('CSRF Protection & Strict JWT Claims', () => {
    it('blocks cookie-authenticated mutations without matching X-CSRF-Token and allows valid tokens', () => {
      const csrf = createCsrfMiddleware();
      const makeRes = () => {
        const res = { statusCode: 200, body: null };
        res.status = (c) => { res.statusCode = c; return res; };
        res.json = (b) => { res.body = b; return res; };
        return res;
      };

      // Missing CSRF header -> 403
      const blockedRes = makeRes();
      let passed = false;
      csrf(
        {
          method: 'POST',
          url: '/playlist',
          cookies: { access_token: 'cookie-jwt', [CSRF_COOKIE_NAME]: 'secret-csrf-123' },
          headers: {},
        },
        blockedRes,
        () => { passed = true; },
      );
      expect(passed).toBe(false);
      expect(blockedRes.statusCode).toBe(403);

      // Matching CSRF header -> allowed
      const okRes = makeRes();
      csrf(
        {
          method: 'POST',
          url: '/playlist',
          cookies: { access_token: 'cookie-jwt', [CSRF_COOKIE_NAME]: 'secret-csrf-123' },
          headers: { 'x-csrf-token': 'secret-csrf-123' },
        },
        okRes,
        () => { passed = true; },
      );
      expect(passed).toBe(true);

      // Bearer token requests bypass CSRF
      let bearerPassed = false;
      csrf(
        {
          method: 'POST',
          url: '/playlist',
          cookies: {},
          headers: { authorization: 'Bearer some-jwt' },
        },
        makeRes(),
        () => { bearerPassed = true; },
      );
      expect(bearerPassed).toBe(true);
    });

    it('rejects JWTs with wrong issuer, wrong audience, or mfa_challenge type', () => {
      const secret = getJwtSecret();
      const badIss = jwt.sign({ sub: 'u1', type: 'access' }, secret, {
        algorithm: 'HS256',
        issuer: 'evil-issuer',
        audience: getJwtAudience(),
      });
      const badAud = jwt.sign({ sub: 'u1', type: 'access' }, secret, {
        algorithm: 'HS256',
        issuer: getJwtIssuer(),
        audience: 'wrong-audience',
      });
      const mfaJwt = jwt.sign({ sub: 'u1', type: 'mfa_challenge' }, secret, {
        algorithm: 'HS256',
      });

      expect(extractAuthPayload({ headers: { authorization: `Bearer ${badIss}` } })).toBeNull();
      expect(extractAuthPayload({ headers: { authorization: `Bearer ${badAud}` } })).toBeNull();
      expect(extractAuthPayload({ headers: { authorization: `Bearer ${mfaJwt}` } })).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // 7. Canonical Schema Integrity (Migration System Removed)
  // ---------------------------------------------------------------------------
  describe('Canonical Database Schema', () => {
    it('defines all required tables in schema.sql without destructive DROP TABLE statements', () => {
      const schemaPath = path.resolve(__dirname, '../database/schema.sql');
      expect(fs.existsSync(schemaPath)).toBe(true);
      const sql = fs.readFileSync(schemaPath, 'utf8');
      const sqlWithoutComments = sql.replace(/--.*$/gm, '');
      expect(sqlWithoutComments).not.toMatch(/DROP\s+TABLE/i);
      for (const table of REQUIRED_TABLES) {
        expect(sql).toMatch(new RegExp(`CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+${table}\\b`, 'i'));
      }
      // Verify legacy migrations folder has been removed
      expect(fs.existsSync(path.resolve(__dirname, '../../migrations'))).toBe(false);
    });
  });
});
