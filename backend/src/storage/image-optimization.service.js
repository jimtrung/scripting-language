import crypto from 'crypto';
import sharp from 'sharp';
import { Injectable, BadRequestException } from '@nestjs/common';
import {
  uploadToRustFS,
  deleteFromRustFS,
  extractStorageKey,
} from './rustfs';

export const MAX_IMAGE_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
export const MAX_IMAGE_DIMENSION = 10000;
export const MAX_IMAGE_PIXELS = 40_000_000; // Decompression-bomb guard (~6325x6325)
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

const SUPPORTED_FORMATS = {
  jpeg: { ext: '.jpg', mime: 'image/jpeg' },
  png: { ext: '.png', mime: 'image/png' },
  webp: { ext: '.webp', mime: 'image/webp' },
};

export const IMAGE_CATEGORIES = {
  'user-avatar': {
    pathPrefix: (entityId) => `images/users/${entityId}/avatar`,
    variants: [64, 128, 256],
    primarySize: 256,
    webpQuality: 82,
    alphaQuality: 90,
  },
  'artist-avatar': {
    pathPrefix: (entityId) => `images/artists/${entityId}/avatar`,
    variants: [64, 128, 256],
    primarySize: 256,
    webpQuality: 82,
    alphaQuality: 90,
  },
  'track-cover': {
    pathPrefix: (entityId) => `images/tracks/${entityId}/cover`,
    variants: [160, 300, 600],
    primarySize: 300,
    webpQuality: 84,
    alphaQuality: 90,
  },
  'album-cover': {
    pathPrefix: (entityId) => `images/albums/${entityId}/cover`,
    variants: [160, 300, 600],
    primarySize: 300,
    webpQuality: 84,
    alphaQuality: 90,
  },
};

const OPTIMIZED_VARIANT_PATTERN =
  /\/images\/(users|artists|tracks|albums)\/[^/]+\/(avatar|cover)\/[^/]+\/(64|128|256|160|300|600)\.webp(\?.*)?$/i;

/**
 * Sanitize entity IDs to prevent path traversal in storage keys.
 */
export function sanitizeEntityId(entityId) {
  const cleaned = String(entityId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned) {
    throw new BadRequestException('Invalid entity identifier for image upload');
  }
  return cleaned;
}

/**
 * Check if a URL already points to an optimized versioned WebP variant.
 */
export function isOptimizedVariantUrl(url) {
  return typeof url === 'string' && OPTIMIZED_VARIANT_PATTERN.test(url);
}

/**
 * Derive sibling variant URLs from a primary optimized image URL.
 * Returns null for legacy or external URLs (backward compatible).
 */
export function deriveImageVariants(primaryUrl) {
  if (!isOptimizedVariantUrl(primaryUrl)) {
    return null;
  }
  const cleanUrl = primaryUrl.split('?')[0];
  const lastSlash = cleanUrl.lastIndexOf('/');
  const baseDir = cleanUrl.slice(0, lastSlash);
  const isAvatar = /\/avatar\/[^/]+\//.test(cleanUrl);

  if (isAvatar) {
    return {
      64: `${baseDir}/64.webp`,
      128: `${baseDir}/128.webp`,
      256: `${baseDir}/256.webp`,
    };
  }
  return {
    160: `${baseDir}/160.webp`,
    300: `${baseDir}/300.webp`,
    600: `${baseDir}/600.webp`,
  };
}

@Injectable()
export class ImageOptimizationService {
  constructor(storage = null) {
    // Injectable storage adapter for clean unit testing
    this.storage = storage || {
      upload: uploadToRustFS,
      remove: deleteFromRustFS,
    };
  }

  /**
   * Validate an image buffer by decoding its actual header & dimensions via sharp.
   * Prevents extension/MIME spoofing and decompression bombs.
   */
  async validateBuffer(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new BadRequestException('Image file is empty');
    }
    if (buffer.length > MAX_IMAGE_FILE_SIZE) {
      throw new BadRequestException(
        `Image exceeds maximum file size of ${Math.round(MAX_IMAGE_FILE_SIZE / (1024 * 1024))} MB`,
      );
    }

    let metadata;
    try {
      metadata = await sharp(buffer, {
        limitInputPixels: MAX_IMAGE_PIXELS,
        failOn: 'error',
      }).metadata();
    } catch (err) {
      const msg = String(err?.message || '');
      if (msg.toLowerCase().includes('pixel limit')) {
        throw new BadRequestException(
          'Image dimensions exceed the maximum allowed pixel limit',
        );
      }
      throw new BadRequestException('Invalid, corrupted, or unsupported image file');
    }

    const formatInfo = SUPPORTED_FORMATS[metadata.format];
    if (!formatInfo) {
      throw new BadRequestException(
        `Unsupported image format "${metadata.format || 'unknown'}". Allowed: JPEG, PNG, WebP`,
      );
    }

    if (
      !metadata.width ||
      !metadata.height ||
      metadata.width > MAX_IMAGE_DIMENSION ||
      metadata.height > MAX_IMAGE_DIMENSION
    ) {
      throw new BadRequestException(
        `Image dimensions must be between 1px and ${MAX_IMAGE_DIMENSION}px`,
      );
    }

    if (metadata.width * metadata.height > MAX_IMAGE_PIXELS) {
      throw new BadRequestException(
        'Image exceeds maximum allowed pixel count',
      );
    }

    return {
      format: metadata.format,
      ext: formatInfo.ext,
      mime: formatInfo.mime,
      width: metadata.width,
      height: metadata.height,
      hasAlpha: Boolean(metadata.hasAlpha),
    };
  }

  /**
   * Generate optimized WebP variants (preserving aspect ratio, alpha transparency,
   * and never upscaling smaller sources) plus keep the original image buffer.
   */
  async generateVariants(buffer, category) {
    const preset = IMAGE_CATEGORIES[category];
    if (!preset) {
      throw new BadRequestException(`Unknown image category "${category}"`);
    }

    const meta = await this.validateBuffer(buffer);
    const variants = [];

    for (const targetSize of preset.variants) {
      const { data, info } = await sharp(buffer, {
        limitInputPixels: MAX_IMAGE_PIXELS,
        failOn: 'error',
      })
        .rotate() // Honor EXIF orientation, then strip metadata
        .resize({
          width: targetSize,
          height: targetSize,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({
          quality: preset.webpQuality,
          alphaQuality: preset.alphaQuality,
          effort: 4,
        })
        .toBuffer({ resolveWithObject: true });

      variants.push({
        size: targetSize,
        width: info.width,
        height: info.height,
        buffer: data,
        contentType: 'image/webp',
        filename: `${targetSize}.webp`,
      });
    }

    return {
      original: {
        buffer,
        ext: meta.ext,
        contentType: meta.mime,
        width: meta.width,
        height: meta.height,
        hasAlpha: meta.hasAlpha,
        filename: `original${meta.ext}`,
      },
      variants,
      primarySize: preset.primarySize,
    };
  }

  /**
   * Validate, generate optimized WebP variants + original, and upload all objects
   * atomically (rolling back uploaded objects if any upload fails).
   */
  async processAndUpload(buffer, { category, entityId, version, bucket } = {}) {
    const preset = IMAGE_CATEGORIES[category];
    if (!preset) {
      throw new BadRequestException(`Unknown image category "${category}"`);
    }

    const safeEntityId = sanitizeEntityId(entityId);
    const safeVersion =
      sanitizeEntityId(version || crypto.randomBytes(6).toString('hex'));
    const prefix = `${preset.pathPrefix(safeEntityId)}/${safeVersion}`;

    const generated = await this.generateVariants(buffer, category);
    const uploadedKeys = [];
    const variantUrls = {};
    let originalUrl = null;

    try {
      const originalKey = `${prefix}/${generated.original.filename}`;
      const origRes = await this.storage.upload(
        generated.original.buffer,
        originalKey,
        generated.original.contentType,
        bucket,
        { cacheControl: IMMUTABLE_CACHE_CONTROL },
      );
      uploadedKeys.push(originalKey);
      originalUrl = origRes.url;

      for (const variant of generated.variants) {
        const key = `${prefix}/${variant.filename}`;
        const res = await this.storage.upload(
          variant.buffer,
          key,
          variant.contentType,
          bucket,
          { cacheControl: IMMUTABLE_CACHE_CONTROL },
        );
        uploadedKeys.push(key);
        variantUrls[variant.size] = res.url;
      }

      return {
        primaryUrl: variantUrls[generated.primarySize] || originalUrl,
        originalUrl,
        variants: variantUrls,
        keys: uploadedKeys,
        version: safeVersion,
        metadata: {
          width: generated.original.width,
          height: generated.original.height,
          format: generated.original.contentType,
          hasAlpha: generated.original.hasAlpha,
        },
      };
    } catch (err) {
      // Partial upload failure rollback: best-effort cleanup of uploaded objects
      await Promise.allSettled(
        uploadedKeys.map((key) => this.storage.remove(key, bucket)),
      );
      throw err;
    }
  }

  /**
   * Delete all associated variants & original for a previously stored optimized URL.
   * Safe no-op for external or legacy URLs.
   */
  async deleteVariantsByUrl(url, bucket) {
    if (!isOptimizedVariantUrl(url)) return [];
    const key = extractStorageKey(url, bucket);
    if (!key) return [];

    const lastSlash = key.lastIndexOf('/');
    const baseDir = key.slice(0, lastSlash);
    const isAvatar = /\/avatar\/[^/]+\//.test(key);
    const sizes = isAvatar ? [64, 128, 256] : [160, 300, 600];

    const candidateKeys = [
      ...sizes.map((size) => `${baseDir}/${size}.webp`),
      `${baseDir}/original.jpg`,
      `${baseDir}/original.png`,
      `${baseDir}/original.webp`,
    ];

    const results = await Promise.allSettled(
      candidateKeys.map((candidate) => this.storage.remove(candidate, bucket)),
    );
    return candidateKeys.filter((_, idx) => results[idx].status === 'fulfilled');
  }
}
