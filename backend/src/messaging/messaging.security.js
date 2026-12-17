import { BadRequestException } from '@nestjs/common';
import { extractAuthPayload } from '../auth/jwt-auth.guard';

export const MESSAGE_TYPES = Object.freeze(['TEXT', 'TRACK', 'PLAYLIST', 'ARTIST']);
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_SEARCH_LENGTH = 100;

/**
 * Build a deterministic, order-independent canonical key for a 1:1 participant pair.
 */
export function buildParticipantPairKey(userIdA, userIdB) {
  const pair = [String(userIdA).toLowerCase(), String(userIdB).toLowerCase()].sort();
  return `${pair[0]}:${pair[1]}`;
}

/**
 * Sanitize message content to prevent XSS and control-character injection.
 * Stores safe plain text while preserving newlines and unicode characters.
 */
export function sanitizeMessageContent(raw, { required = true, maxLength = MAX_MESSAGE_LENGTH } = {}) {
  if (raw === undefined || raw === null) {
    if (required) {
      throw new BadRequestException('Message content is required');
    }
    return '';
  }

  if (typeof raw !== 'string') {
    throw new BadRequestException('Message content must be a string');
  }

  // Strip null bytes and dangerous ASCII control characters (preserve \n and \t)
  let cleaned = raw
    .replace(/\0/g, '')
    .replace(/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  // Neutralize raw HTML tags / script tags while preserving normal text
  cleaned = cleaned
    .replace(/<\s*script[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, (match) =>
      match.replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    );

  if (required && cleaned.length === 0) {
    throw new BadRequestException('Message content cannot be empty');
  }

  if (cleaned.length > maxLength) {
    throw new BadRequestException(
      `Message content exceeds maximum length of ${maxLength} characters`,
    );
  }

  return cleaned;
}

/**
 * Validate and normalize message type.
 */
export function normalizeMessageType(rawType) {
  const normalized = String(rawType || 'TEXT').trim().toUpperCase();
  if (!MESSAGE_TYPES.includes(normalized)) {
    throw new BadRequestException(
      `Invalid messageType. Must be one of: ${MESSAGE_TYPES.join(', ')}`,
    );
  }
  return normalized;
}

/**
 * Safe cookie header parser for Socket.IO handshakes (blocks prototype pollution).
 */
export function parseCookieHeader(cookieHeader) {
  const cookies = {};
  if (typeof cookieHeader !== 'string' || !cookieHeader) {
    return cookies;
  }

  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    if (
      !name ||
      name === '__proto__' ||
      name === 'constructor' ||
      name === 'prototype'
    ) {
      continue;
    }
    const rawVal = part.slice(idx + 1).trim();
    try {
      cookies[name] = decodeURIComponent(rawVal);
    } catch {
      cookies[name] = rawVal;
    }
  }
  return cookies;
}

/**
 * Authenticate a Socket.IO handshake using HttpOnly access_token cookie
 * or explicit Bearer token (handshake.auth.token / Authorization header).
 * Never trusts client-supplied userId fields.
 */
export function extractSocketAuth(socket) {
  const handshake = socket?.handshake || {};
  const headers = handshake.headers || {};
  const cookies = parseCookieHeader(headers.cookie);

  let authHeader = headers.authorization;
  if (!authHeader && typeof handshake.auth?.token === 'string' && handshake.auth.token.trim()) {
    const t = handshake.auth.token.trim();
    authHeader = t.startsWith('Bearer ') ? t : `Bearer ${t}`;
  }

  const fakeRequest = {
    headers: {
      ...headers,
      ...(authHeader ? { authorization: authHeader } : {}),
    },
    cookies,
  };

  return extractAuthPayload(fakeRequest);
}

/**
 * Per-user sliding window rate limiter for WebSocket message creation.
 */
export function createWsRateLimiter({ windowMs = 10_000, max = 15 } = {}) {
  const buckets = new Map();

  return {
    consume(userId) {
      if (process.env.DISABLE_RATE_LIMIT === 'true') {
        return { allowed: true, remaining: max, retryAfterSec: 0 };
      }
      const key = String(userId);
      const now = Date.now();
      const existing = buckets.get(key) || [];
      const fresh = existing.filter((ts) => now - ts < windowMs);

      if (fresh.length >= max) {
        const retryAfterSec = Math.max(1, Math.ceil((fresh[0] + windowMs - now) / 1000));
        buckets.set(key, fresh);
        return { allowed: false, remaining: 0, retryAfterSec };
      }

      fresh.push(now);
      buckets.set(key, fresh);
      return { allowed: true, remaining: Math.max(0, max - fresh.length), retryAfterSec: 0 };
    },
    reset() {
      buckets.clear();
    },
  };
}
