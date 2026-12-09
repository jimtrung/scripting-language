import crypto from 'crypto';
import http from 'http';

/**
 * RustFS S3-compatible Object Storage Client for NestJS backend.
 * Implements AWS Signature Version 4 (SigV4) for zero-dependency S3 operations.
 */

const ENDPOINT =
  process.env.RUSTFS_ENDPOINT ||
  process.env.STORAGE_ENDPOINT ||
  'http://127.0.0.1:9000';
const ACCESS_KEY =
  process.env.RUSTFS_ACCESS_KEY || process.env.STORAGE_ACCESS_KEY || 'jimtrung';
const SECRET_KEY =
  process.env.RUSTFS_SECRET_KEY || process.env.STORAGE_SECRET_KEY || 'trung123';
const DEFAULT_BUCKET =
  process.env.RUSTFS_BUCKET ||
  process.env.STORAGE_BUCKET ||
  'scripting-language';
const REGION = 'us-east-1';

function hmac(key, string) {
  return crypto.createHmac('sha256', key).update(string, 'utf8').digest();
}

function hash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function getSigningKey(secretKey, dateStamp, regionName, serviceName) {
  const kDate = hmac('AWS4' + secretKey, dateStamp);
  const kRegion = hmac(kDate, regionName);
  const kService = hmac(kRegion, serviceName);
  return hmac(kService, 'aws4_request');
}

/**
 * Check if the RustFS server is alive and responding.
 * @returns {Promise<boolean>}
 */
export async function isRustFSAvailable() {
  return new Promise((resolve) => {
    try {
      const url = new URL(`${ENDPOINT}/minio/health/live`);
      const req = http.get(url, { timeout: 3000 }, (res) => {
        resolve(res.statusCode >= 200 && res.statusCode < 400);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
    } catch {
      resolve(false);
    }
  });
}

/**
 * Upload a binary buffer to RustFS object storage.
 * @param {Buffer} buffer - File content
 * @param {string} key - S3 object key (e.g. "audio/tracks/song1.mp3")
 * @param {string} [contentType] - MIME type
 * @param {string} [bucket] - Target bucket name
 * @returns {Promise<{ key: string, url: string, bucket: string }>}
 */
export async function uploadToRustFS(
  buffer,
  key,
  contentType = 'application/octet-stream',
  bucket = DEFAULT_BUCKET,
) {
  const cleanKey = key.replace(/^\/+/, '');
  const url = new URL(`${ENDPOINT}/${bucket}/${cleanKey}`);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const payloadHash = hash(buffer);
  const canonicalHeaders = `host:${url.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'PUT',
    `/${bucket}/${cleanKey}`,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const algorithm = 'AWS4-HMAC-SHA256';
  const credentialScope = `${dateStamp}/${REGION}/s3/aws4_request`;
  const stringToSign = [
    algorithm,
    amzDate,
    credentialScope,
    hash(canonicalRequest),
  ].join('\n');

  const signingKey = getSigningKey(SECRET_KEY, dateStamp, REGION, 's3');
  const signature = crypto
    .createHmac('sha256', signingKey)
    .update(stringToSign, 'utf8')
    .digest('hex');

  const authHeader = `${algorithm} Credential=${ACCESS_KEY}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return new Promise((resolve, reject) => {
    const req = http.request(
      url,
      {
        method: 'PUT',
        timeout: 10000,
        headers: {
          Host: url.host,
          'Content-Type': contentType,
          'Content-Length': buffer.length,
          'x-amz-date': amzDate,
          'x-amz-content-sha256': payloadHash,
          Authorization: authHeader,
        },
      },
      (res) => {
        let responseBody = '';
        res.on('data', (chunk) => (responseBody += chunk));
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            const publicUrl = `${ENDPOINT}/${bucket}/${cleanKey}`;
            resolve({
              key: cleanKey,
              url: publicUrl,
              bucket,
              statusCode: res.statusCode,
            });
          } else {
            reject(
              new Error(
                `RustFS PUT ${cleanKey} returned HTTP ${res.statusCode}: ${responseBody}`,
              ),
            );
          }
        });
      },
    );

    req.on('error', (err) => {
      reject(new Error(`RustFS connection error: ${err.message}`));
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error('RustFS upload timed out after 10s'));
    });

    req.write(buffer);
    req.end();
  });
}

/**
 * Base URL where objects in a bucket are served from.
 * @param {string} [bucket]
 * @returns {string}
 */
export function getStorageBaseUrl(bucket = DEFAULT_BUCKET) {
  return `${ENDPOINT}/${bucket}`;
}

/**
 * Helper to generate a public URL for an existing key.
 * @param {string} key
 * @param {string} [bucket]
 * @returns {string}
 */
export function getRustFSPublicUrl(key, bucket = DEFAULT_BUCKET) {
  const cleanKey = key.replace(/^\/+/, '');
  return `${getStorageBaseUrl(bucket)}/${cleanKey}`;
}
