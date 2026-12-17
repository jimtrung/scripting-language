import crypto from 'crypto';
import https from 'https';
import { Injectable } from '@nestjs/common';
import { Track } from '../database/models';
import {
  getStorageBaseUrl,
  getInternalEndpoint,
  getDefaultBucket,
  extractStorageKey,
} from './rustfs';

export const PUBLIC_MEDIA_PREFIXES = Object.freeze([
  'audio/',
  'images/',
  'covers/',
  'avatars/',
]);

export const PRIVATE_MEDIA_PREFIXES = Object.freeze([
  'private/',
  'backups/',
  'exports/',
]);

export const AUDIO_CACHE_CONTROL = 'public, max-age=31536000, immutable';
export const IMAGE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

const INTERNAL_RUSTFS_URL_RE =
  /^https?:\/\/(rustfs|127\.0\.0\.1|localhost):9000\/([^/]+)\/(.+)$/i;

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

@Injectable()
export class MediaCdnService {
  constructor() {
    this.metrics = {
      uploadSuccessCount: 0,
      uploadFailureCount: 0,
      audioDeliveryErrors: 0,
      imageDeliveryErrors: 0,
      cachePurgeRequests: 0,
      cachePurgeUrlsCount: 0,
      cachePurgeFailures: 0,
      lastPurgeAt: null,
    };
  }

  getCdnBaseUrl() {
    const raw =
      process.env.MEDIA_CDN_BASE_URL ||
      process.env.RUSTFS_PUBLIC_URL ||
      process.env.STORAGE_PUBLIC_URL ||
      '';
    return raw.trim().replace(/\/+$/, '');
  }

  getInternalEndpoint() {
    return getInternalEndpoint();
  }

  getBucket() {
    return getDefaultBucket();
  }

  isCloudflareConfigured() {
    return Boolean(
      (process.env.CLOUDFLARE_ZONE_ID || '').trim() &&
        (process.env.CLOUDFLARE_API_TOKEN || '').trim(),
    );
  }

  /**
   * Sanitize and validate an S3 object key to prevent path traversal.
   */
  sanitizeObjectKey(rawKey) {
    if (typeof rawKey !== 'string') return null;
    const cleaned = rawKey.trim().replace(/^\/+/, '').split('?')[0].split('#')[0];
    if (!cleaned || cleaned.includes('\0') || cleaned.includes('\\')) {
      return null;
    }
    const segments = cleaned.split('/');
    if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
      return null;
    }
    return cleaned;
  }

  isPrivateObjectKey(key) {
    const clean = this.sanitizeObjectKey(key);
    if (!clean) return true;
    return PRIVATE_MEDIA_PREFIXES.some((prefix) => clean.startsWith(prefix));
  }

  isPublicObjectKey(key) {
    const clean = this.sanitizeObjectKey(key);
    if (!clean) return false;
    if (this.isPrivateObjectKey(clean)) return false;
    return PUBLIC_MEDIA_PREFIXES.some((prefix) => clean.startsWith(prefix));
  }

  /**
   * Extract a safe S3 object key from a CDN URL, internal RustFS URL, or relative path.
   */
  extractObjectKey(urlOrKey) {
    if (typeof urlOrKey !== 'string' || !urlOrKey.trim()) return null;
    const trimmed = urlOrKey.trim();

    const cdnBase = this.getCdnBaseUrl();
    if (cdnBase && trimmed.startsWith(`${cdnBase}/`)) {
      return this.sanitizeObjectKey(trimmed.slice(cdnBase.length + 1));
    }

    const fromRustfs = extractStorageKey(trimmed, this.getBucket());
    if (fromRustfs) {
      return this.sanitizeObjectKey(fromRustfs);
    }

    const internalMatch = trimmed.match(INTERNAL_RUSTFS_URL_RE);
    if (internalMatch) {
      return this.sanitizeObjectKey(internalMatch[3]);
    }

    if (trimmed.startsWith('/storage/')) {
      return this.sanitizeObjectKey(trimmed.slice('/storage/'.length));
    }

    if (!/^https?:\/\//i.test(trimmed)) {
      return this.sanitizeObjectKey(trimmed);
    }

    return null;
  }

  /**
   * Convert an internal storage URL, object key, or legacy path to the canonical public CDN URL.
   * Preserves external third-party URLs (e.g., Unsplash) untouched.
   * Refuses to expose private keys as public CDN URLs.
   */
  toPublicMediaUrl(rawUrlOrKey) {
    if (typeof rawUrlOrKey !== 'string' || !rawUrlOrKey.trim()) {
      return rawUrlOrKey || null;
    }
    const trimmed = rawUrlOrKey.trim();

    // External URL that is not our internal RustFS endpoint or CDN
    if (
      /^https?:\/\//i.test(trimmed) &&
      !INTERNAL_RUSTFS_URL_RE.test(trimmed) &&
      !(this.getCdnBaseUrl() && trimmed.startsWith(`${this.getCdnBaseUrl()}/`))
    ) {
      return trimmed;
    }

    const key = this.extractObjectKey(trimmed);
    if (!key) return trimmed;
    if (this.isPrivateObjectKey(key)) {
      throw new Error('Private media objects cannot be exposed via public CDN URLs');
    }

    const cdnBase = this.getCdnBaseUrl();
    if (cdnBase) {
      return `${cdnBase}/${key}`;
    }

    // In local dev without a CDN base URL, preserve already-accessible localhost/127.0.0.1 URLs as-is
    if (/^https?:\/\/(127\.0\.0\.1|localhost):9000\//i.test(trimmed)) {
      return trimmed;
    }

    return `${getStorageBaseUrl(this.getBucket())}/${key}`;
  }

  /**
   * Generate a short-lived AWS SigV4 presigned GET URL for private RustFS objects.
   */
  generateSignedPrivateUrl(objectKey, expiresInSeconds = 300) {
    const cleanKey = this.sanitizeObjectKey(objectKey);
    if (!cleanKey) {
      throw new Error('Invalid object key for signed URL');
    }

    const accessKey =
      process.env.RUSTFS_ACCESS_KEY || process.env.STORAGE_ACCESS_KEY || '';
    const secretKey =
      process.env.RUSTFS_SECRET_KEY || process.env.STORAGE_SECRET_KEY || '';
    if (!accessKey || !secretKey) {
      throw new Error('Storage credentials are required to generate signed URLs');
    }

    const bucket = this.getBucket();
    const region = 'us-east-1';
    const ttl = Math.min(Math.max(Number(expiresInSeconds) || 300, 30), 3600);
    const endpoint = this.getInternalEndpoint();
    const url = new URL(`${endpoint}/${bucket}/${cleanKey}`);

    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;

    const queryParams = new URLSearchParams({
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': `${accessKey}/${credentialScope}`,
      'X-Amz-Date': amzDate,
      'X-Amz-Expires': String(ttl),
      'X-Amz-SignedHeaders': 'host',
    });
    queryParams.sort();

    const canonicalUri = `/${bucket}/${cleanKey}`;
    const canonicalQuery = queryParams.toString();
    const canonicalHeaders = `host:${url.host}\n`;
    const canonicalRequest = [
      'GET',
      canonicalUri,
      canonicalQuery,
      canonicalHeaders,
      'host',
      'UNSIGNED-PAYLOAD',
    ].join('\n');

    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, region);
    const kService = hmacSha256(kRegion, 's3');
    const signingKey = hmacSha256(kService, 'aws4_request');
    const signature = crypto
      .createHmac('sha256', signingKey)
      .update(stringToSign, 'utf8')
      .digest('hex');

    return `${url.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  }

  /**
   * Purge specific affected media URLs from Cloudflare CDN cache (never purges entire zone).
   */
  async purgeCdnUrls(urlsOrKeys = []) {
    const cdnBase = this.getCdnBaseUrl();
    const files = [];

    for (const item of urlsOrKeys) {
      if (!item || typeof item !== 'string') continue;
      if (/^https?:\/\//i.test(item)) {
        files.push(item.split('?')[0]);
      } else if (cdnBase && /^https?:\/\//i.test(cdnBase)) {
        const key = this.sanitizeObjectKey(item);
        if (key && !this.isPrivateObjectKey(key)) {
          files.push(`${cdnBase}/${key}`);
        }
      }
    }

    const uniqueFiles = [...new Set(files)];
    if (uniqueFiles.length === 0) {
      return { purged: false, count: 0, reason: 'no_urls' };
    }

    const zoneId = (process.env.CLOUDFLARE_ZONE_ID || '').trim();
    const apiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();

    if (!zoneId || !apiToken) {
      return {
        purged: false,
        count: uniqueFiles.length,
        files: uniqueFiles,
        reason: 'cloudflare_not_configured',
      };
    }

    this.metrics.cachePurgeRequests += 1;
    let totalPurged = 0;

    // Cloudflare allows up to 30 URLs per purge_cache API call
    for (let i = 0; i < uniqueFiles.length; i += 30) {
      const batch = uniqueFiles.slice(i, i + 30);
      const ok = await this._sendCloudflarePurgeBatch(zoneId, apiToken, batch);
      if (ok) {
        totalPurged += batch.length;
      } else {
        this.metrics.cachePurgeFailures += 1;
      }
    }

    this.metrics.cachePurgeUrlsCount += totalPurged;
    this.metrics.lastPurgeAt = new Date().toISOString();

    return {
      purged: totalPurged > 0,
      count: totalPurged,
      files: uniqueFiles,
    };
  }

  _sendCloudflarePurgeBatch(zoneId, apiToken, files) {
    return new Promise((resolve) => {
      try {
        const body = JSON.stringify({ files });
        const req = https.request(
          `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/purge_cache`,
          {
            method: 'POST',
            timeout: 8000,
            headers: {
              Authorization: `Bearer ${apiToken}`,
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(body),
            },
          },
          (res) => {
            let raw = '';
            res.on('data', (chunk) => {
              raw += chunk;
            });
            res.on('end', () => {
              resolve(res.statusCode >= 200 && res.statusCode < 300);
            });
          },
        );
        req.on('error', () => resolve(false));
        req.on('timeout', () => {
          req.destroy();
          resolve(false);
        });
        req.write(body);
        req.end();
      } catch {
        resolve(false);
      }
    });
  }

  recordUploadResult(success) {
    if (success) {
      this.metrics.uploadSuccessCount += 1;
    } else {
      this.metrics.uploadFailureCount += 1;
    }
  }

  recordDeliveryError(mediaType = 'audio') {
    if (mediaType === 'image') {
      this.metrics.imageDeliveryErrors += 1;
    } else {
      this.metrics.audioDeliveryErrors += 1;
    }
  }

  async getDeliveryMetrics() {
    let totalTracks = 0;
    let totalAudioBytes = 0;
    try {
      const [count, bytes] = await Promise.all([
        Track.count(),
        Track.sum('file_size_bytes'),
      ]);
      totalTracks = Number(count || 0);
      totalAudioBytes = Number(bytes || 0);
    } catch {
      // Ignore DB error in degraded mode
    }

    return {
      cdnConfigured: Boolean(this.getCdnBaseUrl()),
      cdnBaseUrl: this.getCdnBaseUrl() || null,
      cloudflarePurgeEnabled: this.isCloudflareConfigured(),
      storage: {
        bucket: this.getBucket(),
        totalTracks,
        totalAudioBytes,
      },
      counters: {
        ...this.metrics,
      },
    };
  }
}
