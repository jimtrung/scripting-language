import path from 'path';
import { BadRequestException } from '@nestjs/common';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_AUDIO_BYTES = 50 * 1024 * 1024; // 50 MB

const ALLOWED_IMAGES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const ALLOWED_AUDIO = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
};

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/flac',
  'audio/mp4',
  'audio/x-m4a',
]);

function matchesImageMagicBytes(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return true;
  }
  // WEBP: RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return true;
  }
  return false;
}

function matchesAudioMagicBytes(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  // MP3 with ID3 header
  if (buf.toString('ascii', 0, 3) === 'ID3') return true;
  // MP3 MPEG frame sync (11 set bits: 0xFF followed by 0xE0..0xFF)
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return true;
  // WAV: RIFF....WAVE
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WAVE'
  ) {
    return true;
  }
  // OGG: OggS
  if (buf.toString('ascii', 0, 4) === 'OggS') return true;
  // FLAC: fLaC
  if (buf.toString('ascii', 0, 4) === 'fLaC') return true;
  // M4A/MP4: ....ftyp
  if (buf.length >= 8 && buf.toString('ascii', 4, 8) === 'ftyp') return true;
  return false;
}

/**
 * Validate an uploaded image file (cover or avatar).
 * Rejects disallowed extensions (e.g. .svg, .html, .js), invalid MIME types,
 * oversized files, and mismatched magic bytes.
 */
export function validateImageUpload(file, fieldLabel = 'image') {
  if (!file) return null;

  const rawExt = path.extname(file.originalname || '').toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();

  if (rawExt && !ALLOWED_IMAGES[rawExt]) {
    throw new BadRequestException(
      `Unsupported ${fieldLabel} file extension. Allowed: .jpg, .jpeg, .png, .webp`,
    );
  }
  if (mime && mime !== 'application/octet-stream' && !ALLOWED_IMAGE_MIMES.has(mime)) {
    throw new BadRequestException(
      `Unsupported ${fieldLabel} MIME type. Allowed: image/jpeg, image/png, image/webp`,
    );
  }

  const size = file.size ?? file.buffer?.length ?? 0;
  if (size > MAX_IMAGE_BYTES) {
    throw new BadRequestException(
      `${fieldLabel} exceeds maximum size of 10 MB`,
    );
  }

  if (file.buffer && file.buffer.length > 0 && !matchesImageMagicBytes(file.buffer)) {
    throw new BadRequestException(
      `Uploaded ${fieldLabel} content does not match a valid JPEG, PNG, or WebP image`,
    );
  }

  const ext =
    (rawExt && ALLOWED_IMAGES[rawExt] ? rawExt : null) ||
    (mime === 'image/png' ? '.png' : mime === 'image/webp' ? '.webp' : '.jpg');
  const contentType = ALLOWED_IMAGES[ext] || 'image/jpeg';

  return { ext, contentType };
}

/**
 * Validate an uploaded audio file (track).
 */
export function validateAudioUpload(file) {
  if (!file) return null;

  const rawExt = path.extname(file.originalname || '').toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();

  if (rawExt && !ALLOWED_AUDIO[rawExt]) {
    throw new BadRequestException(
      'Unsupported audio file extension. Allowed: .mp3, .wav, .ogg, .flac, .m4a',
    );
  }
  if (mime && mime !== 'application/octet-stream' && !ALLOWED_AUDIO_MIMES.has(mime)) {
    throw new BadRequestException(
      'Unsupported audio MIME type. Allowed: audio/mpeg, audio/wav, audio/ogg, audio/flac, audio/mp4',
    );
  }

  const size = file.size ?? file.buffer?.length ?? 0;
  if (size > MAX_AUDIO_BYTES) {
    throw new BadRequestException('Audio file exceeds maximum size of 50 MB');
  }

  if (file.buffer && file.buffer.length > 0 && !matchesAudioMagicBytes(file.buffer)) {
    throw new BadRequestException(
      'Uploaded audio content does not match a valid MP3, WAV, OGG, FLAC, or M4A file',
    );
  }

  const ext = (rawExt && ALLOWED_AUDIO[rawExt] ? rawExt : null) || '.mp3';
  const contentType = ALLOWED_AUDIO[ext] || 'audio/mpeg';

  return { ext, contentType };
}

/**
 * Validate media/redirect URLs to prevent open redirects to javascript:/data:
 * or protocol-relative URLs.
 */
export function isSafeMediaUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  const trimmed = url.trim();
  if (/[\r\n\x00-\x1f]/.test(trimmed)) return false;
  // Allow app-relative paths (but NOT protocol-relative //evil.com)
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Escape HTML special characters for safe interpolation in email templates.
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
