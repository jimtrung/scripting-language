import crypto from 'crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(str) {
  const clean = String(str || '')
    .toUpperCase()
    .replace(/=+$/g, '')
    .replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/**
 * Generate a 160-bit cryptographically random Base32 TOTP secret (RFC 4226 / RFC 6238).
 */
export function generateBase32Secret(byteLength = 20) {
  return base32Encode(crypto.randomBytes(byteLength));
}

/**
 * Compute an RFC 6238 TOTP code for a given Base32 secret and time step.
 */
export function generateTotpForStep(secretBase32, step) {
  const key = base32Decode(secretBase32);
  const counterBuf = Buffer.alloc(8);
  const bigStep = BigInt(step);
  counterBuf.writeBigUInt64BE(bigStep, 0);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binary % 10 ** TOTP_DIGITS;
  return String(otp).padStart(TOTP_DIGITS, '0');
}

export function getCurrentTotpStep(nowMs = Date.now()) {
  return Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
}

/**
 * Verify a 6-digit TOTP code with +/- window steps (default +/- 1 step = 30s skew).
 * Enforces replay protection by rejecting any step <= lastUsedStep.
 * Returns { valid: boolean, matchedStep: number | null }.
 */
export function verifyTotp(
  secretBase32,
  token,
  { window = 1, nowMs = Date.now(), lastUsedStep = null } = {},
) {
  const cleanToken = String(token || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanToken)) {
    return { valid: false, matchedStep: null };
  }

  const currentStep = getCurrentTotpStep(nowMs);
  const tokenBuf = Buffer.from(cleanToken, 'utf8');

  for (let delta = -window; delta <= window; delta++) {
    const candidateStep = currentStep + delta;
    if (lastUsedStep !== null && lastUsedStep !== undefined && candidateStep <= Number(lastUsedStep)) {
      continue; // Replay protection: already consumed this or a newer step
    }
    const expected = generateTotpForStep(secretBase32, candidateStep);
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

export function buildOtpAuthUri({ secret, accountName, issuer = 'Resonance' }) {
  const label = encodeURIComponent(`${issuer}:${accountName}`);
  const encIssuer = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encIssuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;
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
 * Generate N high-entropy single-use recovery codes (format: XXXX-XXXX).
 */
export function generateRecoveryCodes(count = 8) {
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
  const expected = Buffer.from(parts[2], 'hex');
  const actual = crypto.scryptSync(normalized, parts[1], 32);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
