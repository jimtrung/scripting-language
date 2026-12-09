import 'dotenv/config';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { AuthService } from './auth.service';
import { query, pool } from '../database/pool';

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';

describe('Auth & Password Reset Integration', () => {
  let authService;
  const testEmail = `test_flow_${Date.now()}@example.com`;
  const testUsername = `user_${Date.now()}`;
  const initialPassword = 'InitialSecret123!';
  const updatedPassword = 'NewSecretPassword456!';
  let userId;
  let resetToken;

  beforeAll(async () => {
    authService = new AuthService();
    try {
      await authService.onModuleInit();
    } catch (_) {}
  });

  afterAll(async () => {
    if (userId) {
      await query('DELETE FROM users WHERE id = $1', [userId]).catch(() => {});
    }
    await pool.end().catch(() => {});
  });

  it('1. signup returns 2h access_token and 168h refresh_token', async () => {
    const signupRes = await authService.signup(
      testUsername,
      testEmail,
      initialPassword,
    );
    expect(signupRes.access_token).toBeDefined();
    expect(signupRes.refresh_token).toBeDefined();
    userId = signupRes.user.id;

    // Verify access_token has 2h (7200s) TTL
    const accessDecoded = jwt.verify(signupRes.access_token, JWT_SECRET);
    expect(accessDecoded.exp - accessDecoded.iat).toBe(7200);

    // Verify refresh_token has 168h (604800s) TTL
    const refreshDecoded = jwt.verify(signupRes.refresh_token, JWT_SECRET);
    expect(refreshDecoded.exp - refreshDecoded.iat).toBe(604800);

    // Verify refresh_token is saved in DB
    const dbToken = await query(
      'SELECT * FROM refresh_tokens WHERE user_id = $1 AND token = $2',
      [userId, signupRes.refresh_token],
    );
    expect(dbToken.rows.length).toBe(1);
    expect(dbToken.rows[0].revoked_at).toBeNull();
  });

  it('2. refresh with valid refresh_token returns a new 2h access_token', async () => {
    // Signin to get tokens
    const signinRes = await authService.signin(testUsername, initialPassword);
    const refreshRes = await authService.refresh(signinRes.refresh_token);

    expect(refreshRes.access_token).toBeDefined();
    const refreshedDecoded = jwt.verify(refreshRes.access_token, JWT_SECRET);
    expect(refreshedDecoded.exp - refreshedDecoded.iat).toBe(7200);
  });

  it('3. forgotPassword generates a secure hashed token without exposing it in HTTP response', async () => {
    const forgotRes = await authService.forgotPassword(testEmail);
    expect(forgotRes.message).toBeDefined();
    // OWASP A07: resetToken and resetUrl must NEVER be returned in the HTTP response
    expect(forgotRes.resetToken).toBeUndefined();
    expect(forgotRes.resetUrl).toBeUndefined();

    const dbReset = await query(
      'SELECT * FROM password_resets WHERE email = $1 AND used_at IS NULL ORDER BY created_at DESC LIMIT 1',
      [testEmail],
    );
    expect(dbReset.rows.length).toBe(1);
    expect(dbReset.rows[0].token).toHaveLength(64); // SHA-256 hex digest
    expect(new Date(dbReset.rows[0].expires_at).getTime()).toBeGreaterThan(
      Date.now(),
    );

    // Insert a known raw token (hashed with SHA-256) to verify resetPassword flow end-to-end
    resetToken = crypto.randomBytes(32).toString('hex');
    const hashed = crypto.createHash('sha256').update(resetToken).digest('hex');
    await query(
      'UPDATE password_resets SET token = $1 WHERE id = $2',
      [hashed, dbReset.rows[0].id],
    );
  });

  it('4. resetPassword updates password, marks token used, and revokes refresh tokens', async () => {
    const resetRes = await authService.resetPassword(
      resetToken,
      updatedPassword,
    );
    expect(resetRes.message).toContain('successfully');

    // Token should now be marked used (stored as SHA-256 hash)
    const hashed = crypto.createHash('sha256').update(resetToken).digest('hex');
    const dbReset = await query(
      'SELECT * FROM password_resets WHERE token = $1',
      [hashed],
    );
    expect(dbReset.rows[0].used_at).not.toBeNull();

    // Active refresh tokens should be revoked
    const revokedTokens = await query(
      'SELECT * FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NOT NULL',
      [userId],
    );
    expect(revokedTokens.rows.length).toBeGreaterThan(0);
  });

  it('5. signin succeeds with new password and fails with old password', async () => {
    const signinNew = await authService.signin(testUsername, updatedPassword);
    expect(signinNew.access_token).toBeDefined();

    await expect(
      authService.signin(testUsername, initialPassword),
    ).rejects.toThrow();
  });

  it('6. reusing already-used reset token is rejected', async () => {
    await expect(
      authService.resetPassword(resetToken, 'AnotherPassword123!'),
    ).rejects.toThrow();
  });
});
