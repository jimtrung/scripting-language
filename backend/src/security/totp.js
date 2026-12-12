import crypto from 'crypto';
import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_ALGORITHM = 'SHA1';
export const DEFAULT_TOTP_WINDOW = 1;
export const DEFAULT_RECOVERY_CODE_COUNT = 10;

function normalizeBase32(str) {
  return String(str || '')
    .toUpperCase()
    .replace(/=+$/g, '')
    .replace(/[^A-Z2-7]/g, '');
}

export function base32Encode(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const arrayBuf = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new OTPAuth.Secret({ buffer: arrayBuf }).base32;
}

export function base32Decode(str) {
  const clean = normalizeBase32(str);
  if (!clean) return Buffer.alloc(0);
  const secret = OTPAuth.Secret.fromBase32(clean);
  return Buffer.from(secret.buffer);
}

/**
 * Generate a 160-bit cryptographically random Base32 TOTP secret (RFC 4226 / RFC 6238).
 */
export function generateBase32Secret(byteLength = 20) {
  return base32Encode(crypto.randomBytes(byteLength));
}

function createTotpInstance({ secretBase32, accountName = 'user', issuer = 'Resonance' }) {
  const cleanSecret = normalizeBase32(secretBase32);
  if (!cleanSecret) {
    throw new Error('Invalid TOTP secret');
  }
  return new OTPAuth.TOTP({
    issuer,
    label: accountName,
    algorithm: TOTP_ALGORITHM,
    digits: TOTP_DIGITS,
    period: TOTP_STEP_SECONDS,
    secret: OTPAuth.Secret.fromBase32(cleanSecret),
  });
}

/**
 * Compute an RFC 6238 TOTP code for a given Base32 secret and time step using otpauth.
 */
export function generateTotpForStep(secretBase32, step) {
  const totp = createTotpInstance({ secretBase32 });
  const timestampMs = Number(step) * TOTP_STEP_SECONDS * 1000;
  return totp.generate({ timestamp: timestampMs });
}

export function getCurrentTotpStep(nowMs = Date.now()) {
  return Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
}

/**
 * Verify a 6-digit TOTP code with +/- window steps (default +/- 1 step = 30s skew).
 * Uses constant-time comparison and enforces replay protection by rejecting any step <= lastUsedStep.
 * Returns { valid: boolean, matchedStep: number | null }.
 */
export function verifyTotp(
  secretBase32,
  token,
  { window = DEFAULT_TOTP_WINDOW, nowMs = Date.now(), lastUsedStep = null } = {},
) {
  const cleanToken = String(token || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanToken)) {
    return { valid: false, matchedStep: null };
  }

  let totp;
  try {
    totp = createTotpInstance({ secretBase32 });
  } catch {
    return { valid: false, matchedStep: null };
  }

  const currentStep = getCurrentTotpStep(nowMs);
  const tokenBuf = Buffer.from(cleanToken, 'utf8');
  const maxDrift = Math.max(0, Math.min(Number(window) || 0, 2));

  for (let delta = -maxDrift; delta <= maxDrift; delta++) {
    const candidateStep = currentStep + delta;
    if (
      lastUsedStep !== null &&
      lastUsedStep !== undefined &&
      candidateStep <= Number(lastUsedStep)
    ) {
      continue; // Replay protection: already consumed this or a newer step
    }
    const expected = totp.generate({
      timestamp: candidateStep * TOTP_STEP_SECONDS * 1000,
    });
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (
      tokenBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(tokenBuf, expectedBuf)
    ) {
      return { valid: true, matchedStep: candidateStep };
    }
  }

  return { valid: false, matchedStep: null };
}

/**
 * Build a standard RFC 6238 otpauth://totp/ provisioning URI compatible with
 * Google Authenticator, Microsoft Authenticator, Authy, and 1Password.
 */
export function buildOtpAuthUri({ secret, accountName, issuer = 'Resonance' }) {
  const totp = createTotpInstance({
    secretBase32: secret,
    accountName: String(accountName || 'user'),
    issuer: String(issuer || 'Resonance'),
  });
  return totp.toString();
}

/**
 * Generate a local PNG data URL QR code for an otpauth:// provisioning URI.
 * Never sends secrets to any external third-party QR service.
 */
export async function generateQrCodeDataUrl(otpauthUri) {
  return QRCode.toDataURL(otpauthUri, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 240,
    color: {
      dark: '#0b0b0d',
      light: '#ffffff',
    },
  });
}

/**
 * Derive a 32-byte AES-256 key from TOTP_ENCRYPTION_KEY (stored outside the DB).
 */
function getTotpEncryptionKey() {
  const raw = (process.env.TOTP_ENCRYPTION_KEY || '').trim();
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('TOTP_ENCRYPTION_KEY must be set in production');
    }
    // Non-production deterministic fallback derived from JWT_SECRET or dev salt
    const fallback = process.env.JWT_SECRET || 'dev-totp-encryption-key-not-for-prod';
    return crypto.createHash('sha256').update(fallback, 'utf8').digest();
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

/**
 * Encrypt a TOTP secret using AES-256-GCM (returns "v1:<ivHex>:<tagHex>:<ctHex>").
 */
export function encryptTotpSecret(plaintextSecret) {
  const key = getTotpEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintextSecret, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${ct.toString('hex')}`;
}

/**
 * Decrypt an AES-256-GCM encrypted TOTP secret.
 */
export function decryptTotpSecret(payload) {
  const parts = String(payload || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted TOTP secret format');
  }
  const key = getTotpEncryptionKey();
  const iv = Buffer.from(parts[1], 'hex');
  const tag = Buffer.from(parts[2], 'hex');
  const ct = Buffer.from(parts[3], 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

/**
 * Generate N high-entropy single-use recovery codes (format: XXXXX-XXXXX).
 */
export function generateRecoveryCodes(count = DEFAULT_RECOVERY_CODE_COUNT) {
  const codes = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase(); // 10 hex chars = 40 bits
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5, 10)}`);
  }
  return codes;
}

/**
 * Hash a recovery code with a per-code random salt using scrypt.
 */
export function hashRecoveryCode(code) {
  const normalized = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(normalized, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyRecoveryCode(code, storedHash) {
  const parts = String(storedHash || '').split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const normalized = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!normalized) return false;
  const expected = Buffer.from(parts[2], 'hex');
  const actual = crypto.scryptSync(normalized, parts[1], 32);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
