import { NestFactory } from '@nestjs/core';
import crypto from 'crypto';
import express from 'express';
import multer from 'multer';
import { AppModule, ObserveInstrument } from './app.module';
import { getJwtSecret } from './auth/jwt-auth.guard';
import { AllExceptionsFilter } from './security/all-exceptions.filter';
import { createRateLimiter } from './security/rate-limit';
import { createCsrfMiddleware } from './security/csrf.middleware';
import { MAX_AUDIO_BYTES } from './security/file-validation';
import { ensurePublicReadBucket } from './storage/rustfs';
import { ensureAnalyticsSchema } from './database/analytics-schema';
import { ensureMessagingSchema } from './database/messaging-schema';
import { ensureReportingSchema } from './database/reporting-schema';
import { MessagingGateway } from './messaging/messaging.gateway';

function buildAllowedOrigins() {
  const defaults = [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ];
  const configured = [];
  if (process.env.FRONTEND_URL) {
    configured.push(process.env.FRONTEND_URL.trim().replace(/\/$/, ''));
  }
  if (process.env.ALLOWED_HOSTS) {
    for (const raw of process.env.ALLOWED_HOSTS.split(',')) {
      const trimmed = raw.trim().replace(/\/$/, '');
      if (trimmed) configured.push(trimmed);
    }
  }
  return new Set([...defaults, ...configured]);
}

async function bootstrap() {
  // Fail fast in production if JWT_SECRET is missing or insecure
  getJwtSecret();

  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
    rawBody: true,
  });

  // Hide Express framework fingerprint & trust reverse proxy (Nginx/Caddy/Cloudflare)
  const httpAdapter = app.getHttpAdapter();
  if (httpAdapter && typeof httpAdapter.getInstance === 'function') {
    const expressApp = httpAdapter.getInstance();
    if (expressApp && typeof expressApp.disable === 'function') {
      expressApp.disable('x-powered-by');
    }
    if (expressApp && typeof expressApp.set === 'function') {
      const trustProxy = process.env.TRUST_PROXY ?? '1';
      expressApp.set('trust proxy', trustProxy === 'true' ? true : Number(trustProxy) || 1);
    }
  }

  // Graceful shutdown for SIGTERM/SIGINT on VPS/Docker restarts
  app.enableShutdownHooks();

  // Centralized exception handling (prevents stack trace / internal error leaks)
  app.useGlobalFilters(new AllExceptionsFilter());

  // Request ID correlation & request body size / timeout hardening
  app.use((req, res, next) => {
    const incomingId = req.headers['x-request-id'];
    const requestId =
      typeof incomingId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(incomingId)
        ? incomingId
        : crypto.randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const isUploadOrBackup =
      (req.headers['content-type'] || '').includes('multipart/form-data') ||
      (req.url || '').startsWith('/api/admin/backups') ||
      (req.url || '').startsWith('/admin/backups');
    const timeoutMs = isUploadOrBackup ? 120_000 : 30_000;
    if (typeof req.setTimeout === 'function') req.setTimeout(timeoutMs);
    if (typeof res.setTimeout === 'function') res.setTimeout(timeoutMs);
    next();
  });

  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  // HTTP security headers
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=()',
    );
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'",
    );
    if (process.env.NODE_ENV === 'production') {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains',
      );
    }
    next();
  });

  // Restrictive CORS allowlist
  const allowedOrigins = buildAllowedOrigins();
  app.enableCors({
    origin: (origin, callback) => {
      // Allow non-browser / same-origin requests without an Origin header
      if (!origin) {
        return callback(null, true);
      }
      const normalized = origin.replace(/\/$/, '');
      if (allowedOrigins.has(normalized)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    allowedHeaders: 'Content-Type,Accept,Authorization,X-CSRF-Token,X-Request-Id,X-Turnstile-Token,X-Captcha-Token',
  });

  // Parse cookies safely from incoming request headers
  app.use((req, res, next) => {
    if (!req.cookies) {
      req.cookies = {};
      const cookieHeader = req.headers.cookie;
      if (cookieHeader) {
        cookieHeader.split(';').forEach((cookie) => {
          const parts = cookie.trim().split('=');
          if (parts.length >= 2) {
            const name = parts[0].trim();
            if (name && name !== '__proto__' && name !== 'constructor' && name !== 'prototype') {
              try {
                req.cookies[name] = decodeURIComponent(parts.slice(1).join('='));
              } catch {
                req.cookies[name] = parts.slice(1).join('=');
              }
            }
          }
        });
      }
    }
    next();
  });

  // Double-Submit Cookie CSRF protection for cookie-authenticated mutations
  app.use(createCsrfMiddleware());

  // Configurable distributed (Redis-backed) per-user rate limiting
  const envInt = (name, fallback) => {
    const parsed = Number.parseInt(process.env[name] || '', 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };

  const authSignInLimiter = createRateLimiter({
    name: 'auth-signin',
    windowMs: envInt('RATE_LIMIT_LOGIN_WINDOW_MS', 15 * 60 * 1000),
    max: envInt('RATE_LIMIT_LOGIN_MAX', 20),
    message: 'Too many authentication attempts. Please try again later.',
  });
  const authRecoveryLimiter = createRateLimiter({
    name: 'auth-recovery',
    windowMs: envInt('RATE_LIMIT_RECOVERY_WINDOW_MS', 15 * 60 * 1000),
    max: envInt('RATE_LIMIT_RECOVERY_MAX', 10),
    message: 'Too many verification or password reset requests. Please try again later.',
  });
  const authSignUpLimiter = createRateLimiter({
    name: 'auth-signup',
    windowMs: envInt('RATE_LIMIT_SIGNUP_WINDOW_MS', 15 * 60 * 1000),
    max: envInt('RATE_LIMIT_SIGNUP_MAX', 15),
    message: 'Too many registration attempts. Please try again later.',
  });
  const auth2faLimiter = createRateLimiter({
    name: 'auth-2fa',
    windowMs: envInt('RATE_LIMIT_2FA_WINDOW_MS', 15 * 60 * 1000),
    max: envInt('RATE_LIMIT_2FA_MAX', 10),
    message: 'Too many two-factor authentication attempts. Please try again later.',
  });
  const authOAuthLimiter = createRateLimiter({
    name: 'auth-oauth',
    windowMs: envInt('RATE_LIMIT_OAUTH_WINDOW_MS', 15 * 60 * 1000),
    max: envInt('RATE_LIMIT_OAUTH_MAX', 20),
    message: 'Too many OAuth requests. Please try again later.',
  });
  const searchLimiter = createRateLimiter({
    name: 'api-search',
    windowMs: envInt('RATE_LIMIT_SEARCH_WINDOW_MS', 60 * 1000),
    max: envInt('RATE_LIMIT_SEARCH_MAX', 60),
    message: 'Too many search requests. Please slow down.',
  });
  const uploadLimiter = createRateLimiter({
    name: 'api-upload',
    windowMs: envInt('RATE_LIMIT_UPLOAD_WINDOW_MS', 15 * 60 * 1000),
    max: envInt('RATE_LIMIT_UPLOAD_MAX', 20),
    message: 'Too many upload requests. Please try again later.',
  });
  const messagingSendLimiter = createRateLimiter({
    name: 'api-messaging-send',
    windowMs: envInt('RATE_LIMIT_MESSAGING_WINDOW_MS', 60 * 1000),
    max: envInt('RATE_LIMIT_MESSAGING_MAX', 60),
    message: 'You are sending messages too quickly. Please slow down.',
  });
  const reportSubmitLimiter = createRateLimiter({
    name: 'api-music-reports',
    windowMs: envInt('RATE_LIMIT_REPORTS_WINDOW_MS', 15 * 60 * 1000),
    max: envInt('RATE_LIMIT_REPORTS_MAX', 10),
    message: 'Too many track reports submitted. Please wait before submitting another report.',
  });
  const paymentCreateLimiter = createRateLimiter({
    name: 'api-payment-create',
    windowMs: envInt('RATE_LIMIT_PAYMENT_WINDOW_MS', 15 * 60 * 1000),
    max: envInt('RATE_LIMIT_PAYMENT_MAX', 20),
    message: 'Too many payment creation requests. Please wait before trying again.',
  });
  const generalApiLimiter = createRateLimiter({
    name: 'api-general',
    windowMs: envInt('RATE_LIMIT_GENERAL_WINDOW_MS', 60 * 1000),
    max: envInt('RATE_LIMIT_GENERAL_MAX', 200),
    message: 'Rate limit exceeded. Please slow down.',
  });

  app.use('/auth/signin', authSignInLimiter);
  app.use('/auth/login', authSignInLimiter);
  app.use('/auth/signup', authSignUpLimiter);
  app.use('/auth/register', authSignUpLimiter);
  app.use('/auth/forgot-password', authRecoveryLimiter);
  app.use('/auth/reset-password', authRecoveryLimiter);
  app.use('/auth/verify-email', authRecoveryLimiter);
  app.use('/auth/resend-verification-email', authRecoveryLimiter);
  app.use('/auth/2fa', auth2faLimiter);
  app.use('/auth/oauth', authOAuthLimiter);
  app.use('/auth/google', authOAuthLimiter);
  app.use('/auth/refresh', authSignInLimiter);
  app.use('/search', searchLimiter);
  app.use('/track', (req, res, next) =>
    req.method === 'POST' ? uploadLimiter(req, res, next) : next(),
  );
  app.use('/api/conversations', (req, res, next) =>
    req.method === 'POST' ? messagingSendLimiter(req, res, next) : next(),
  );
  app.use('/api/tracks', (req, res, next) =>
    req.method === 'POST' && req.url.includes('/reports')
      ? reportSubmitLimiter(req, res, next)
      : next(),
  );
  app.use('/api/payments/create', (req, res, next) =>
    req.method === 'POST' ? paymentCreateLimiter(req, res, next) : next(),
  );
  app.use('/api/subscriptions', (req, res, next) =>
    req.method === 'POST' &&
    (req.url.startsWith('/checkout') ||
      req.url.startsWith('/renew') ||
      req.url.startsWith('/switch-interval'))
      ? paymentCreateLimiter(req, res, next)
      : next(),
  );
  app.use(generalApiLimiter);

  // Handle multipart/form-data with strict size & file-count limits
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_AUDIO_BYTES,
      files: 5,
      fields: 50,
    },
  }).any();
  app.use((req, res, next) => {
    const contentType = req.headers['content-type'] || '';
    if (contentType.includes('multipart/form-data')) {
      upload(req, res, (err) => {
        if (err) return next(err);
        next();
      });
    } else {
      next();
    }
  });

  // Ensure additive schema columns, analytics tables, and messaging tables exist before accepting traffic
  await ensureAnalyticsSchema().catch((err) => {
    console.warn('[DB] Startup analytics schema check skipped:', err?.message || err);
  });
  await ensureMessagingSchema().catch((err) => {
    console.warn('[DB] Startup messaging schema check skipped:', err?.message || err);
  });
  await ensureReportingSchema().catch((err) => {
    console.warn('[DB] Startup reporting schema check skipped:', err?.message || err);
  });

  // Attach Socket.IO real-time messaging gateway to the HTTP server
  const messagingGateway = app.get(MessagingGateway);
  if (messagingGateway && typeof messagingGateway.attachToServer === 'function') {
    messagingGateway.attachToServer(app.getHttpServer(), allowedOrigins);
  }

  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST || '0.0.0.0';
  await app.listen(port, host);
  console.log(`Backend server is running on http://${host}:${port}`);

  // Ensure RustFS bucket exists and allows public GET for /storage/* media
  ensurePublicReadBucket().catch((err) => {
    console.warn('[RustFS] Startup bucket policy check skipped:', err?.message || err);
  });
}
bootstrap();
