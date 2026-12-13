import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { Op, sequelize } from '../database/orm';
import { DatabaseBackup } from '../database/models';
import { isUuid } from '../database/pool';
import { logSecurityEvent } from './security-logger';

const execFileAsync = promisify(execFile);

/**
 * Resolve PostgreSQL CLI binaries (pg_dump, pg_restore, psql).
 * Supports PG_DUMP_PATH / PG_BIN_DIR env vars and auto-detects standard
 * Windows PostgreSQL installations when pg_dump is not in PATH.
 */
export function resolvePgBinary(binaryName) {
  const envKey = `${binaryName.toUpperCase()}_PATH`;
  const explicitPath = (process.env[envKey] || '').trim();
  if (explicitPath && fs.existsSync(explicitPath)) {
    return explicitPath;
  }

  const exeName = process.platform === 'win32' ? `${binaryName}.exe` : binaryName;
  const pgBinDir = (process.env.PG_BIN_DIR || '').trim();
  if (pgBinDir) {
    const candidate = path.join(pgBinDir, exeName);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  if (process.platform === 'win32') {
    const roots = [
      process.env.ProgramFiles || 'C:\\Program Files',
      process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
    ];
    const candidates = [];
    for (const root of roots) {
      const pgRoot = path.join(root, 'PostgreSQL');
      if (!fs.existsSync(pgRoot)) continue;
      let entries = [];
      try {
        entries = fs.readdirSync(pgRoot, { withFileTypes: true });
      } catch {
        continue;
      }
      const versions = entries
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort((a, b) => (parseFloat(b) || 0) - (parseFloat(a) || 0));
      for (const ver of versions) {
        const binPath = path.join(pgRoot, ver, 'bin', exeName);
        if (fs.existsSync(binPath)) {
          candidates.push(binPath);
        }
        const runtimePath = path.join(pgRoot, ver, 'pgAdmin 4', 'runtime', exeName);
        if (fs.existsSync(runtimePath)) {
          candidates.push(runtimePath);
        }
      }
    }
    if (candidates.length > 0) {
      return candidates[0];
    }
  }

  return binaryName;
}

export function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function getBackupEncryptionKey() {
  const raw = (process.env.BACKUP_ENCRYPTION_KEY || '').trim();
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('BACKUP_ENCRYPTION_KEY must be set in production');
    }
    const devFallback = process.env.JWT_SECRET || 'dev-backup-encryption-key-not-for-prod';
    return crypto.createHash('sha256').update(devFallback, 'utf8').digest();
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

/**
 * Encrypt a plaintext backup buffer using AES-256-GCM.
 */
export function encryptBackupBuffer(plaintextBuf) {
  const key = getBackupEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintextBuf), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext,
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    ciphertextSha256: sha256Hex(ciphertext),
    plaintextSha256: sha256Hex(plaintextBuf),
  };
}

/**
 * Verify ciphertext SHA-256, decrypt via AES-256-GCM, and verify plaintext SHA-256.
 */
export function decryptAndVerifyBackupBuffer(
  ciphertextBuf,
  { expectedCiphertextSha256, expectedPlaintextSha256 = null, ivHex, authTagHex },
) {
  const actualCipherHash = sha256Hex(ciphertextBuf);
  if (expectedCiphertextSha256 && actualCipherHash !== expectedCiphertextSha256) {
    throw new Error('Backup integrity check failed: ciphertext SHA-256 mismatch');
  }

  const key = getBackupEncryptionKey();
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  let plaintext;
  try {
    plaintext = Buffer.concat([decipher.update(ciphertextBuf), decipher.final()]);
  } catch {
    throw new Error('Backup decryption failed: invalid AES-256-GCM authentication tag or key');
  }

  const actualPlainHash = sha256Hex(plaintext);
  if (expectedPlaintextSha256 && actualPlainHash !== expectedPlaintextSha256) {
    throw new Error('Decrypted backup integrity check failed: plaintext SHA-256 mismatch');
  }

  return { plaintext, plaintextSha256: actualPlainHash, ciphertextSha256: actualCipherHash };
}

@Injectable()
export class BackupService {
  constructor() {
    this._timer = null;
    this._tableReady = false;
  }

  async _ensureBackupTable() {
    if (this._tableReady) return;
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS database_backups (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        database_name TEXT NOT NULL,
        file_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        file_size BIGINT NOT NULL DEFAULT 0,
        sha256_hash TEXT NOT NULL,
        plaintext_sha256 TEXT,
        encryption_alg TEXT NOT NULL DEFAULT 'aes-256-gcm',
        iv_hex TEXT NOT NULL,
        auth_tag_hex TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('Completed', 'Verified', 'Failed', 'Pruned')),
        triggered_by UUID REFERENCES users(id) ON DELETE SET NULL,
        error_message TEXT,
        verified_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    this._tableReady = true;
  }

  getRetentionPolicy() {
    return {
      retentionDays: Math.max(parseInt(process.env.BACKUP_RETENTION_DAYS || '14', 10) || 14, 1),
      maxCount: Math.max(parseInt(process.env.BACKUP_MAX_COUNT || '20', 10) || 20, 1),
    };
  }

  _getBackupDir() {
    const dir = (process.env.BACKUP_DIR || path.resolve(process.cwd(), 'backups')).trim();
    return path.resolve(dir);
  }

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    const hours = Number(process.env.BACKUP_INTERVAL_HOURS || '0');
    if (Number.isFinite(hours) && hours > 0) {
      const intervalMs = Math.max(hours, 1) * 60 * 60 * 1000;
      this._timer = setInterval(() => {
        this.createBackup({ triggeredBy: null }).catch((err) => {
          logSecurityEvent('scheduled_backup_failed', { error: err.message }, 'high');
        });
      }, intervalMs);
      if (typeof this._timer.unref === 'function') {
        this._timer.unref();
      }
    }
  }

  onModuleDestroy() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  async listBackups(limit = 30) {
    await this._ensureBackupTable();
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 30, 1), 100);
    return DatabaseBackup.findAll({
      attributes: [
        'id',
        'database_name',
        'file_name',
        'file_size',
        'sha256_hash',
        'plaintext_sha256',
        'encryption_alg',
        'status',
        'triggered_by',
        'error_message',
        'verified_at',
        'created_at',
      ],
      order: [['created_at', 'DESC']],
      limit: safeLimit,
      raw: true,
    });
  }

  /**
   * Execute an encrypted PostgreSQL backup (pg_dump -> AES-256-GCM -> SHA-256 -> private disk).
   */
  async createBackup({ triggeredBy = null } = {}) {
    await this._ensureBackupTable();
    const backupDir = this._getBackupDir();
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });

    const dbName = process.env.DB_NAME || 'music_streaming';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const id = crypto.randomUUID();
    const fileName = `backup_${dbName.replace(/[^a-zA-Z0-9_-]/g, '_')}_${stamp}_${id.slice(0, 8)}.sql.enc`;
    const filePath = path.join(backupDir, fileName);

    let dumpBuf;
    try {
      const args = process.env.DATABASE_URL
        ? ['--dbname', process.env.DATABASE_URL, '--no-owner', '--no-acl']
        : [
            '-h',
            process.env.DB_HOST || 'localhost',
            '-p',
            String(process.env.DB_PORT || 5432),
            '-U',
            process.env.DB_USERNAME || 'postgres',
            '--no-owner',
            '--no-acl',
            dbName,
          ];

      const pgDumpBin = resolvePgBinary('pg_dump');
      const { stdout } = await execFileAsync(pgDumpBin, args, {
        encoding: 'buffer',
        maxBuffer: 256 * 1024 * 1024, // 256MB
        env: {
          ...process.env,
          PGPASSWORD: process.env.DB_PASSWORD || '',
        },
      });
      dumpBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout, 'utf8');
    } catch (err) {
      await DatabaseBackup.create({
        id,
        database_name: dbName,
        file_name: fileName,
        file_path: filePath,
        file_size: 0,
        sha256_hash: '',
        encryption_alg: 'aes-256-gcm',
        iv_hex: '',
        auth_tag_hex: '',
        status: 'Failed',
        triggered_by: triggeredBy,
        error_message: err.message,
      });
      logSecurityEvent('db_backup_failed', { backupId: id, error: err.message }, 'high');
      throw new InternalServerErrorException(
        'Database backup failed (ensure pg_dump is installed on the backend host).',
      );
    }

    const encrypted = encryptBackupBuffer(dumpBuf);
    fs.writeFileSync(filePath, encrypted.ciphertext, { mode: 0o600 });

    const created = await DatabaseBackup.create({
      id,
      database_name: dbName,
      file_name: fileName,
      file_path: filePath,
      file_size: encrypted.ciphertext.length,
      sha256_hash: encrypted.ciphertextSha256,
      plaintext_sha256: encrypted.plaintextSha256,
      encryption_alg: 'aes-256-gcm',
      iv_hex: encrypted.ivHex,
      auth_tag_hex: encrypted.authTagHex,
      status: 'Completed',
      triggered_by: triggeredBy,
    });

    await this.applyRetentionPolicy();

    logSecurityEvent('db_backup_created', {
      backupId: id,
      fileSize: encrypted.ciphertext.length,
      sha256: encrypted.ciphertextSha256,
      triggeredBy,
    });

    return {
      id: created.id,
      database_name: created.database_name,
      file_name: created.file_name,
      file_size: created.file_size,
      sha256_hash: created.sha256_hash,
      encryption_alg: created.encryption_alg,
      status: created.status,
      created_at: created.created_at,
    };
  }

  /**
   * Verify both ciphertext SHA-256 integrity and AES-256-GCM decryption + plaintext SHA-256.
   */
  async verifyBackup(backupId) {
    await this._ensureBackupTable();
    if (!isUuid(backupId)) {
      throw new NotFoundException('Backup not found');
    }
    const record = await DatabaseBackup.findByPk(backupId);
    if (!record) {
      throw new NotFoundException('Backup not found');
    }
    if (!fs.existsSync(record.file_path)) {
      throw new BadRequestException('Backup file is missing from storage');
    }

    const ciphertextBuf = fs.readFileSync(record.file_path);
    let decrypted;
    try {
      decrypted = decryptAndVerifyBackupBuffer(ciphertextBuf, {
        expectedCiphertextSha256: record.sha256_hash,
        expectedPlaintextSha256: record.plaintext_sha256,
        ivHex: record.iv_hex,
        authTagHex: record.auth_tag_hex,
      });
    } catch (err) {
      logSecurityEvent(
        'db_backup_integrity_failed',
        { backupId, error: err.message },
        'critical',
      );
      throw new BadRequestException(err.message);
    }

    await record.update({ status: 'Verified', verified_at: new Date() });
    logSecurityEvent('db_backup_verified', { backupId });
    return {
      backupId: record.id,
      verified: true,
      ciphertextMatches: true,
      plaintextMatches: true,
      decryptedBytes: decrypted.plaintext.length,
      id: record.id,
      database_name: record.database_name,
      file_name: record.file_name,
      file_size: record.file_size,
      sha256_hash: record.sha256_hash,
      encryption_alg: record.encryption_alg,
      status: record.status,
      verified_at: record.verified_at,
      created_at: record.created_at,
    };
  }

  async applyRetentionPolicy() {
    const retentionDays = Math.max(parseInt(process.env.BACKUP_RETENTION_DAYS || '14', 10) || 14, 1);
    const maxCount = Math.max(parseInt(process.env.BACKUP_MAX_COUNT || '20', 10) || 20, 1);
    const cutoffDate = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);

    const activeBackups = await DatabaseBackup.findAll({
      where: { status: { [Op.in]: ['Completed', 'Verified'] } },
      order: [['created_at', 'DESC']],
    });

    const toPrune = activeBackups.filter(
      (b, idx) => idx >= maxCount || new Date(b.created_at) < cutoffDate,
    );

    for (const row of toPrune) {
      try {
        if (row.file_path && fs.existsSync(row.file_path)) {
          fs.unlinkSync(row.file_path);
        }
      } catch {
        // Ignore already-deleted file
      }
      await row.update({ status: 'Pruned' });
    }
  }
}
