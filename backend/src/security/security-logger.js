const SENSITIVE_KEY_PATTERN =
  /pass(word)?|token|secret|authorization|cookie|api[-_]?key|private[-_]?key|credential/i;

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
 * Extract a sanitized client IP from an Express/Nest request.
 */
export function getClientIp(req) {
  if (!req) return 'unknown';
  const forwarded = req.headers?.['x-forwarded-for'];
  const raw =
    (typeof forwarded === 'string' && forwarded.split(',')[0].trim()) ||
    req.ip ||
    req.socket?.remoteAddress ||
    'unknown';
  return sanitizeLogValue(String(raw));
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
