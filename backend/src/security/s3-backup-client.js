import crypto from 'crypto';

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function encodeRfc3986Path(objectKey) {
  return String(objectKey || '')
    .split('/')
    .map((seg) =>
      encodeURIComponent(seg).replace(
        /[!'()*]/g,
        (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
      ),
    )
    .join('/');
}

/**
 * Compute AWS Signature Version 4 headers for S3-compatible storage
 * (Cloudflare R2, Backblaze B2, AWS S3, RustFS).
 */
export function buildS3SignedHeaders({
  method,
  endpoint,
  bucket,
  key = '',
  queryString = '',
  accessKey,
  secretKey,
  region = 'auto',
  payloadHash = sha256Hex(''),
  contentType = null,
}) {
  const baseUrl = new URL(endpoint);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const normalizedKey = key ? `/${encodeRfc3986Path(key.replace(/^\/+/, ''))}` : '';
  const canonicalUri = `/${encodeURIComponent(bucket)}${normalizedKey}`;
  const host = baseUrl.host;

  const headers = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) {
    headers['content-type'] = contentType;
  }

  const sortedKeys = Object.keys(headers).sort();
  const canonicalHeaders = sortedKeys
    .map((k) => `${k}:${headers[k]}\n`)
    .join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    queryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto
    .createHmac('sha256', kSigning)
    .update(stringToSign, 'utf8')
    .digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const url = `${baseUrl.origin}${canonicalUri}${queryString ? `?${queryString}` : ''}`;

  return {
    url,
    headers: {
      ...headers,
      Authorization: authorization,
    },
  };
}

export async function s3PutObject({
  endpoint,
  bucket,
  key,
  body,
  contentType = 'application/octet-stream',
  accessKey,
  secretKey,
  region = 'auto',
}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const signed = buildS3SignedHeaders({
    method: 'PUT',
    endpoint,
    bucket,
    key,
    accessKey,
    secretKey,
    region,
    payloadHash: sha256Hex(buf),
    contentType,
  });

  const res = await fetch(signed.url, {
    method: 'PUT',
    headers: signed.headers,
    body: buf,
  });

  if (!res.ok) {
    throw new Error(`S3 PUT ${key} failed with HTTP ${res.status}`);
  }
  return { etag: res.headers.get('etag') || null, status: res.status };
}

export async function s3GetObject({
  endpoint,
  bucket,
  key,
  accessKey,
  secretKey,
  region = 'auto',
}) {
  const signed = buildS3SignedHeaders({
    method: 'GET',
    endpoint,
    bucket,
    key,
    accessKey,
    secretKey,
    region,
  });

  const res = await fetch(signed.url, { method: 'GET', headers: signed.headers });
  if (!res.ok) {
    throw new Error(`S3 GET ${key} failed with HTTP ${res.status}`);
  }
  const arrayBuf = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuf),
    contentType: res.headers.get('content-type') || 'application/octet-stream',
    etag: res.headers.get('etag') || null,
  };
}

export async function s3DeleteObject({
  endpoint,
  bucket,
  key,
  accessKey,
  secretKey,
  region = 'auto',
}) {
  const signed = buildS3SignedHeaders({
    method: 'DELETE',
    endpoint,
    bucket,
    key,
    accessKey,
    secretKey,
    region,
  });

  const res = await fetch(signed.url, { method: 'DELETE', headers: signed.headers });
  if (!res.ok && res.status !== 404) {
    throw new Error(`S3 DELETE ${key} failed with HTTP ${res.status}`);
  }
  return { deleted: true };
}

export async function s3ListObjects({
  endpoint,
  bucket,
  prefix = '',
  accessKey,
  secretKey,
  region = 'auto',
}) {
  const objects = [];
  let continuationToken = null;

  do {
    const params = new URLSearchParams();
    if (continuationToken) params.set('continuation-token', continuationToken);
    params.set('list-type', '2');
    if (prefix) params.set('prefix', prefix);
    params.sort();

    const signed = buildS3SignedHeaders({
      method: 'GET',
      endpoint,
      bucket,
      queryString: params.toString(),
      accessKey,
      secretKey,
      region,
    });

    const res = await fetch(signed.url, { method: 'GET', headers: signed.headers });
    if (!res.ok) {
      throw new Error(`S3 LIST failed with HTTP ${res.status}`);
    }
    const xml = await res.text();
    const contentRegex = /<Contents>([\s\S]*?)<\/Contents>/g;
    let match;
    while ((match = contentRegex.exec(xml)) !== null) {
      const block = match[1];
      const keyMatch = block.match(/<Key>([\s\S]*?)<\/Key>/);
      const sizeMatch = block.match(/<Size>(\d+)<\/Size>/);
      const etagMatch = block.match(/<ETag>([\s\S]*?)<\/ETag>/);
      const modMatch = block.match(/<LastModified>([\s\S]*?)<\/LastModified>/);
      if (keyMatch) {
        const xmlEntities = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
        objects.push({
          key: keyMatch[1].replace(/&(amp|lt|gt|quot|apos);/g, (entity) => xmlEntities[entity]),
          size: sizeMatch ? Number(sizeMatch[1]) : 0,
          etag: etagMatch ? etagMatch[1].replace(/&quot;|"/g, '') : '',
          lastModified: modMatch ? modMatch[1] : null,
        });
      }
    }

    const nextMatch = xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/);
    continuationToken = nextMatch ? nextMatch[1] : null;
  } while (continuationToken);

  return objects;
}

/**
 * Grandfather-Father-Son (GFS) retention pruner.
 * Keeps the newest `daily` distinct calendar days, `weekly` distinct ISO weeks,
 * and `monthly` distinct YYYY-MM months. Returns items eligible for pruning.
 */
export function computeGfsRetentionPruneList(
  items,
  { daily = 7, weekly = 4, monthly = 6 } = {},
) {
  const sorted = [...items].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );

  const keepIds = new Set();
  const seenDays = new Set();
  const seenWeeks = new Set();
  const seenMonths = new Set();

  for (const item of sorted) {
    const dt = new Date(item.createdAt);
    if (Number.isNaN(dt.getTime())) continue;

    const dayKey = dt.toISOString().slice(0, 10);
    const monthKey = dt.toISOString().slice(0, 7);

    // ISO week key (YYYY-Www)
    const tmp = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
    tmp.setUTCDate(tmp.getUTCDate() + 4 - (tmp.getUTCDay() || 7));
    const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil(((tmp - yearStart) / 86400000 + 1) / 7);
    const weekKey = `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;

    let kept = false;
    if (seenDays.size < daily && !seenDays.has(dayKey)) {
      seenDays.add(dayKey);
      kept = true;
    }
    if (seenWeeks.size < weekly && !seenWeeks.has(weekKey)) {
      seenWeeks.add(weekKey);
      kept = true;
    }
    if (seenMonths.size < monthly && !seenMonths.has(monthKey)) {
      seenMonths.add(monthKey);
      kept = true;
    }

    if (kept) {
      keepIds.add(item.id || item.fileName);
    }
  }

  return sorted.filter((item) => !keepIds.has(item.id || item.fileName));
}
