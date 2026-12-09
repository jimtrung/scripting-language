import crypto from 'crypto';
import http from 'http';
import https from 'https';

/**
 * RustFS S3-compatible Object Storage Client for NestJS backend.
 * Implements AWS Signature Version 4 (SigV4) for zero-dependency S3 operations
 * (PUT with Cache-Control, DELETE, HEAD, and health check).
 */

const ENDPOINT =
  process.env.RUSTFS_ENDPOINT ||
  process.env.STORAGE_ENDPOINT ||
  'http://127.0.0.1:9000';
const ACCESS_KEY =
  process.env.RUSTFS_ACCESS_KEY || process.env.STORAGE_ACCESS_KEY || '';
const SECRET_KEY =
  process.env.RUSTFS_SECRET_KEY || process.env.STORAGE_SECRET_KEY || '';
const DEFAULT_BUCKET =
  process.env.RUSTFS_BUCKET ||
  process.env.STORAGE_BUCKET ||
  'scripting-language';
const REGION = 'us-east-1';

function getTransport(url) {
  return url.protocol === 'https:' ? https : http;
}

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

function signS3Request({ method, bucket, cleanKey, payloadHash, url }) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const canonicalHeaders = `host:${url.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    method,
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

  return { amzDate, authHeader };
}

/**
 * Check if the RustFS server is alive and responding.
 * @returns {Promise<boolean>}
 */
export async function isRustFSAvailable() {
  return new Promise((resolve) => {
    try {
      const url = new URL(`${ENDPOINT}/${DEFAULT_BUCKET}`);
      const transport = getTransport(url);
      const req = transport.request(
        url,
        { method: 'HEAD', timeout: 3000 },
        (res) => {
          resolve(res.statusCode >= 200 && res.statusCode < 500);
        },
      );
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
      req.end();
    } catch {
      resolve(false);
    }
  });
}

/**
 * Upload a binary buffer to RustFS object storage.
 * @param {Buffer} buffer - File content
 * @param {string} key - S3 object key (e.g. "images/users/<id>/avatar/<v>/256.webp")
 * @param {string} [contentType] - MIME type
 * @param {string} [bucket] - Target bucket name
 * @param {{ cacheControl?: string }} [options]
 * @returns {Promise<{ key: string, url: string, bucket: string, statusCode: number }>}
 */
export async function uploadToRustFS(
  buffer,
  key,
  contentType = 'application/octet-stream',
  bucket = DEFAULT_BUCKET,
  options = {},
) {
  const cleanKey = key.replace(/^\/+/, '');
  const url = new URL(`${ENDPOINT}/${bucket}/${cleanKey}`);
  const payloadHash = hash(buffer);
  const { amzDate, authHeader } = signS3Request({
    method: 'PUT',
    bucket,
    cleanKey,
    payloadHash,
    url,
  });

  const headers = {
    Host: url.host,
    'Content-Type': contentType,
    'Content-Length': buffer.length,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    Authorization: authHeader,
  };

  if (options && options.cacheControl) {
    headers['Cache-Control'] = options.cacheControl;
  }

  return new Promise((resolve, reject) => {
    const transport = getTransport(url);
    const req = transport.request(
      url,
      {
        method: 'PUT',
        timeout: 10000,
        headers,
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
 * Delete an object from RustFS object storage.
 * Resolves cleanly on 200/204/404.
 */
export async function deleteFromRustFS(key, bucket = DEFAULT_BUCKET) {
  const cleanKey = key.replace(/^\/+/, '');
  const url = new URL(`${ENDPOINT}/${bucket}/${cleanKey}`);
  const payloadHash = hash('');
  const { amzDate, authHeader } = signS3Request({
    method: 'DELETE',
    bucket,
    cleanKey,
    payloadHash,
    url,
  });

  return new Promise((resolve, reject) => {
    const transport = getTransport(url);
    const req = transport.request(
      url,
      {
        method: 'DELETE',
        timeout: 10000,
        headers: {
          Host: url.host,
          'x-amz-date': amzDate,
          'x-amz-content-sha256': payloadHash,
          Authorization: authHeader,
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => {
          if (
            (res.statusCode >= 200 && res.statusCode < 300) ||
            res.statusCode === 404
          ) {
            resolve({ key: cleanKey, bucket, deleted: res.statusCode !== 404 });
          } else {
            reject(
              new Error(`RustFS DELETE ${cleanKey} returned HTTP ${res.statusCode}`),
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
      reject(new Error('RustFS delete timed out after 10s'));
    });
    req.end();
  });
}

/**
 * Check if an object exists in RustFS via signed HEAD request.
 */
export async function existsInRustFS(key, bucket = DEFAULT_BUCKET) {
  const cleanKey = key.replace(/^\/+/, '');
  const url = new URL(`${ENDPOINT}/${bucket}/${cleanKey}`);
  const payloadHash = hash('');
  const { amzDate, authHeader } = signS3Request({
    method: 'HEAD',
    bucket,
    cleanKey,
    payloadHash,
    url,
  });

  return new Promise((resolve) => {
    const transport = getTransport(url);
    const req = transport.request(
      url,
      {
        method: 'HEAD',
        timeout: 5000,
        headers: {
          Host: url.host,
          'x-amz-date': amzDate,
          'x-amz-content-sha256': payloadHash,
          Authorization: authHeader,
        },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 300);
      },
    );

    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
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
 * Extract the S3 object key from a full storage URL for the configured bucket.
 * Returns null if the URL does not belong to this storage base URL.
 */
export function extractStorageKey(url, bucket = DEFAULT_BUCKET) {
  if (typeof url !== 'string' || !url.trim()) return null;
  const base = `${getStorageBaseUrl(bucket)}/`;
  if (!url.startsWith(base)) return null;
  return url.slice(base.length).split('?')[0] || null;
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
