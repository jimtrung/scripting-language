import { NestFactory } from '@nestjs/core';
import multer from 'multer';
import { AppModule, ObserveInstrument } from './app.module';
import { getJwtSecret } from './auth/jwt-auth.guard';
import { AllExceptionsFilter } from './security/all-exceptions.filter';
import { createRateLimiter } from './security/rate-limit';
import { MAX_AUDIO_BYTES } from './security/file-validation';
import { ensurePublicReadBucket } from './storage/rustfs';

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
    allowedHeaders: 'Content-Type,Accept,Authorization',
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

  // Rate limiting on sensitive authentication endpoints
  const authSignInLimiter = createRateLimiter({
    name: 'auth-signin',
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: 'Too many authentication attempts. Please try again later.',
  });
  const authRecoveryLimiter = createRateLimiter({
    name: 'auth-recovery',
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many password reset requests. Please try again later.',
  });
  const authSignUpLimiter = createRateLimiter({
    name: 'auth-signup',
    windowMs: 15 * 60 * 1000,
    max: 15,
    message: 'Too many registration attempts. Please try again later.',
  });

  app.use('/auth/signin', authSignInLimiter);
  app.use('/auth/login', authSignInLimiter);
  app.use('/auth/signup', authSignUpLimiter);
  app.use('/auth/register', authSignUpLimiter);
  app.use('/auth/forgot-password', authRecoveryLimiter);
  app.use('/auth/reset-password', authRecoveryLimiter);
  app.use('/auth/verify-email', authRecoveryLimiter);
  app.use('/auth/resend-verification-email', authRecoveryLimiter);
  app.use('/auth/refresh', authSignInLimiter);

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
