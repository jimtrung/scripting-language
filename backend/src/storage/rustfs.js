import crypto from 'crypto';
import http from 'http';
import https from 'https';

/**
 * RustFS S3-compatible Object Storage Client for NestJS backend.
 * Implements AWS Signature Version 4 (SigV4) for zero-dependency S3 operations
 * (PUT with Cache-Control, DELETE, HEAD, and health check).
 */

const USE_SSL =
  String(
    process.env.RUSTFS_USE_SSL ?? process.env.STORAGE_USE_SSL ?? 'false',
  )
    .trim()
    .toLowerCase() === 'true';

function resolveEndpoint(rawEndpoint, useSsl) {
  const trimmed = String(rawEndpoint || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    return `${useSsl ? 'https' : 'http'}://127.0.0.1:9000`;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return useSsl ? trimmed.replace(/^http:\/\//i, 'https://') : trimmed;
  }
  return `${useSsl ? 'https' : 'http'}://${trimmed}`;
}

const ENDPOINT = resolveEndpoint(
  process.env.RUSTFS_INTERNAL_ENDPOINT ||
    process.env.RUSTFS_ENDPOINT ||
    process.env.STORAGE_ENDPOINT ||
    'http://127.0.0.1:9000',
  USE_SSL,
);
const PUBLIC_BASE_URL = (
  process.env.MEDIA_CDN_BASE_URL ||
  process.env.RUSTFS_PUBLIC_URL ||
  process.env.STORAGE_PUBLIC_URL ||
  ''
)
  .trim()
  .replace(/\/+$/, '');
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

function signS3Request({
  method,
  bucket,
  cleanKey = '',
  canonicalQuery = '',
  payloadHash,
  url,
}) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const canonicalUri = cleanKey ? `/${bucket}/${cleanKey}` : `/${bucket}`;
  const canonicalHeaders = `host:${url.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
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
 * Ensure the configured RustFS bucket exists and has a public-read (s3:GetObject)
 * bucket policy so /storage/* covers, avatars, and audio files never return 403.
 */
export async function ensurePublicReadBucket(bucket = DEFAULT_BUCKET) {
  if (!ACCESS_KEY || !SECRET_KEY) return false;

  const sendSignedBucketReq = (method, queryStr, bodyBuf, contentType) =>
    new Promise((resolve) => {
      try {
        const suffix = queryStr ? `?${queryStr}` : '';
        const url = new URL(`${ENDPOINT}/${bucket}${suffix}`);
        const payload = bodyBuf || Buffer.alloc(0);
        const payloadHash = hash(payload);
        const canonicalQuery = queryStr
          ? queryStr.includes('=')
            ? queryStr
            : `${queryStr}=`
          : '';
        const { amzDate, authHeader } = signS3Request({
          method,
          bucket,
          cleanKey: '',
          canonicalQuery,
          payloadHash,
          url,
        });

        const headers = {
          Host: url.host,
          'Content-Length': payload.length,
          'x-amz-content-sha256': payloadHash,
          'x-amz-date': amzDate,
          Authorization: authHeader,
        };
        if (contentType) headers['Content-Type'] = contentType;

        const transport = getTransport(url);
        const req = transport.request(
          url,
          { method, headers, timeout: 5000 },
          (res) => {
            let body = '';
            res.on('data', (c) => {
              body += c;
            });
            res.on('end', () => resolve({ status: res.statusCode, body }));
          },
        );
        req.on('error', (err) => resolve({ status: 0, body: err.message }));
        req.on('timeout', () => {
          req.destroy();
          resolve({ status: 0, body: 'timeout' });
        });
        if (payload.length > 0) req.write(payload);
        req.end();
      } catch (err) {
        resolve({ status: 0, body: err.message });
      }
    });

  // 1. Create bucket if missing (200 OK or 409 BucketAlreadyOwnedByYou are both fine)
  await sendSignedBucketReq('PUT', '', Buffer.alloc(0), null);

  // 2. Apply scoped public-read policy ONLY for public media prefixes
  // (never exposes private/*, backups/*, or exports/* objects publicly)
  const policyJson = JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Principal: { AWS: ['*'] },
        Action: ['s3:GetObject'],
        Resource: [
          `arn:aws:s3:::${bucket}/audio/*`,
          `arn:aws:s3:::${bucket}/images/*`,
          `arn:aws:s3:::${bucket}/covers/*`,
          `arn:aws:s3:::${bucket}/avatars/*`,
        ],
      },
    ],
  });
  const res = await sendSignedBucketReq(
    'PUT',
    'policy',
    Buffer.from(policyJson, 'utf8'),
    'application/json',
  );
  if (res.status >= 200 && res.status < 300) {
    console.info(`[RustFS] Bucket "${bucket}" verified with public-read policy.`);
    return true;
  }
  console.warn(
    `[RustFS] Could not apply public-read policy on "${bucket}" (HTTP ${res.status}): ${res.body}`,
  );
  return false;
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
            const publicUrl = PUBLIC_BASE_URL
              ? `${PUBLIC_BASE_URL}/${cleanKey}`
              : `${ENDPOINT}/${bucket}/${cleanKey}`;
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
 * Prefers the configured HTTPS public URL when set for the default bucket.
 * @param {string} [bucket]
 * @returns {string}
 */
export function getStorageBaseUrl(bucket = DEFAULT_BUCKET) {
  if (PUBLIC_BASE_URL && bucket === DEFAULT_BUCKET) {
    return PUBLIC_BASE_URL;
  }
  return `${ENDPOINT}/${bucket}`;
}

/**
 * Extract the S3 object key from a full storage URL for the configured bucket.
 * Returns null if the URL does not belong to this storage base URL.
 */
export function extractStorageKey(url, bucket = DEFAULT_BUCKET) {
  if (typeof url !== 'string' || !url.trim()) return null;
  const bases = [
    ...(PUBLIC_BASE_URL && bucket === DEFAULT_BUCKET ? [`${PUBLIC_BASE_URL}/`] : []),
    `${ENDPOINT}/${bucket}/`,
  ];
  for (const base of bases) {
    if (url.startsWith(base)) {
      return url.slice(base.length).split('?')[0] || null;
    }
  }
  return null;
}

export function getInternalEndpoint() {
  return ENDPOINT;
}

export function getDefaultBucket() {
  return DEFAULT_BUCKET;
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
