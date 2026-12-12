import crypto from 'crypto';
import { getClientIp, logSecurityEvent } from './security-logger';

export const CSRF_COOKIE_NAME = 'csrf_token';
export const CSRF_HEADER_NAME = 'x-csrf-token';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const EXEMPT_PREFIXES = [
  '/auth/signin',
  '/auth/login',
  '/auth/signup',
  '/auth/register',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/verify-email',
  '/auth/resend-verification-email',
  '/auth/2fa/verify',
  '/auth/2fa/recovery',
  '/auth/2fa/verify-login',
  '/api/payments/vnpay/ipn',
  '/api/payments/vnpay/return',
  '/api/payments/momo/callback',
  '/api/payments/bank-transfer/webhook',
];

export function generateCsrfToken() {
  return crypto.randomBytes(24).toString('hex');
}

export function setCsrfCookie(res, token = generateCsrfToken()) {
  if (!res || typeof res.cookie !== 'function') return token;
  const isProd = process.env.NODE_ENV === 'production';
  const cookieOpts = {
    maxAge: 7 * 24 * 60 * 60 * 1000,
    httpOnly: false, // Readable by SPA to echo back in X-CSRF-Token header
    secure: isProd,
    sameSite: 'lax',
    path: '/',
  };
  if (process.env.COOKIE_DOMAIN) {
    cookieOpts.domain = process.env.COOKIE_DOMAIN;
  }
  res.cookie(CSRF_COOKIE_NAME, token, cookieOpts);
  return token;
}

function timingSafeMatch(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Double-Submit Cookie CSRF protection for cookie-authenticated mutating requests.
 * Requests authenticated via explicit `Authorization: Bearer` headers (e.g. CLI/service clients)
 * or public unauthenticated entrypoints/webhooks are exempt.
 */
export function createCsrfMiddleware() {
  return function csrfMiddleware(req, res, next) {
    const method = (req.method || 'GET').toUpperCase();
    if (SAFE_METHODS.has(method)) {
      return next();
    }

    // Explicit Bearer header auth is not ambiently sent by browsers -> immune to CSRF
    const authHeader = req.headers?.authorization || '';
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      return next();
    }

    // Only enforce when authentication cookies are present on the request
    const hasAuthCookie = Boolean(
      req.cookies?.access_token || req.cookies?.refresh_token,
    );
    if (!hasAuthCookie) {
      return next();
    }

    const reqPath = (req.originalUrl || req.url || '').split('?')[0];
    if (EXEMPT_PREFIXES.some((prefix) => reqPath === prefix || reqPath.startsWith(`${prefix}/`))) {
      return next();
    }

    const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
    const headerToken = req.headers?.[CSRF_HEADER_NAME];

    if (!timingSafeMatch(cookieToken, headerToken)) {
      logSecurityEvent(
        'csrf_validation_failed',
        {
          ip: getClientIp(req),
          method,
          path: reqPath,
        },
        'high',
      );
      return res.status(403).json({
        statusCode: 403,
        message: 'Invalid or missing CSRF token',
      });
    }

    return next();
  };
}
