const SENSITIVE_KEY_PATTERN =
  /pass(word)?|token|secret|authorization|cookie|api[-_]?key|private[-_]?key|credential/i;

function normalizeIp(raw) {
  if (!raw) return '';
  let ip = String(raw).trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip;
}

function ipv4ToInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    num = (num << 8) | octet;
  }
  return num >>> 0;
}

function ipMatchesEntry(ip, entry) {
  if (ip === entry) return true;
  if (!entry.includes('/')) return false;
  const [subnet, prefixStr] = entry.split('/');
  const prefix = Number(prefixStr);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  const ipInt = ipv4ToInt(ip);
  const subnetInt = ipv4ToInt(subnet);
  if (ipInt === null || subnetInt === null) return false;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (subnetInt & mask);
}

/**
 * Determine whether a direct socket address is an explicitly trusted reverse proxy.
 * Supports exact IPs and IPv4 CIDRs (e.g. 127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12).
 */
export function isTrustedProxy(remoteAddress) {
  const ip = normalizeIp(remoteAddress);
  if (!ip) return false;

  const configured = (process.env.TRUSTED_PROXIES || '').trim();
  if (configured) {
    const allowed = configured
      .split(',')
      .map((s) => normalizeIp(s))
      .filter(Boolean);
    return allowed.some((entry) => ipMatchesEntry(ip, entry));
  }

  // Default trusted proxies: loopback & RFC1918 Docker bridge subnets ONLY when TRUST_PROXY is not 'false'
  if (process.env.TRUST_PROXY === 'false' || process.env.TRUST_PROXY === '0') {
    return false;
  }
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  const match172 = ip.match(/^172\.(\d+)\./);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

/**
 * Strip CR/LF and non-printable control characters to prevent log injection.
 */
export function sanitizeLogValue(value) {
  if (typeof value === 'string') {
    return value.replace(/[\r\n\x00-\x1f\x7f]/g, ' ').slice(0, 500);
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeLogValue);
  }
  if (value && typeof value === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        clean[k] = '[REDACTED]';
      } else {
        clean[k] = sanitizeLogValue(v);
      }
    }
    return clean;
  }
  return value;
}

/**
 * Extract a spoof-resistant client IP from an Express/Nest request.
 * Only trusts X-Forwarded-For when the immediate socket peer is a trusted reverse proxy,
 * selecting the rightmost untrusted hop to defeat client-injected XFF headers.
 */
export function getClientIp(req) {
  if (!req) return 'unknown';

  const socketIp = normalizeIp(req.socket?.remoteAddress || req.ip || '');
  const forwarded = req.headers?.['x-forwarded-for'];

  if (typeof forwarded === 'string' && forwarded.trim() && isTrustedProxy(socketIp)) {
    const hops = forwarded
      .split(',')
      .map((h) => normalizeIp(h))
      .filter(Boolean);
    // Walk from right to left and return the first hop that is NOT a trusted proxy
    for (let i = hops.length - 1; i >= 0; i--) {
      if (!isTrustedProxy(hops[i])) {
        return sanitizeLogValue(hops[i]);
      }
    }
    if (hops.length > 0) {
      return sanitizeLogValue(hops[0]);
    }
  }

  return sanitizeLogValue(socketIp || 'unknown');
}

/**
 * Emit a structured JSON security audit log entry with redaction & log-injection protection.
 */
export function logSecurityEvent(event, details = {}, severity = 'info') {
  const entry = {
    timestamp: new Date().toISOString(),
    category: 'SECURITY_AUDIT',
    severity,
    event: sanitizeLogValue(String(event || 'unknown')),
    ...sanitizeLogValue(details),
  };

  const serialized = JSON.stringify(entry);
  if (severity === 'critical' || severity === 'high') {
    console.error(serialized);
  } else if (severity === 'warn') {
    console.warn(serialized);
  } else {
    console.info(serialized);
  }
  return entry;
}
