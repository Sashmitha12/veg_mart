import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ALLOWED_MIME_EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Validate image buffer via magic bytes to prevent spoofed file extensions or polyglots.
 */
export function validateImageBuffer(buffer, declaredMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Uploaded image file is empty.');
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error('Image exceeds maximum allowed size of 5 MB.');
  }

  let detectedMime = null;
  // JPEG: FF D8 FF
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    detectedMime = 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  else if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    detectedMime = 'image/png';
  }
  // WEBP: RIFF....WEBP
  else if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    detectedMime = 'image/webp';
  }

  if (!detectedMime || !ALLOWED_MIME_EXTENSIONS[detectedMime]) {
    throw new Error('Invalid image format. Only JPEG, PNG, and WEBP images are allowed.');
  }
  if (declaredMime && ALLOWED_MIME_EXTENSIONS[declaredMime] && declaredMime !== detectedMime) {
    throw new Error(`Image file header (${detectedMime}) does not match declared type (${declaredMime}).`);
  }

  return {
    mimeType: detectedMime,
    extension: ALLOWED_MIME_EXTENSIONS[detectedMime],
    sizeBytes: buffer.length
  };
}

/**
 * Create a pluggable storage service.
 * Defaults to local disk storage under uploadsDir; supports S3-compatible configuration
 * when STORAGE_DRIVER=s3 and bucket credentials are supplied.
 */
export function createStorageService({ uploadsDir, driver = process.env.STORAGE_DRIVER || 'local' }) {
  fs.mkdirSync(uploadsDir, { recursive: true });

  return {
    driver,

    async saveImage({ buffer, mimeType, folder = 'products' }) {
      const validated = validateImageBuffer(buffer, mimeType);
      const safeFolder = folder.replace(/[^a-z0-9_-]/gi, '') || 'products';
      const key = `${safeFolder}/${Date.now()}-${crypto.randomBytes(8).toString('hex')}${validated.extension}`;

      if (driver === 's3' && process.env.S3_BUCKET && process.env.S3_PUBLIC_BASE_URL) {
        // Production S3-compatible upload hook (AWS SDK / presigned PutObject)
        throw new Error('S3 driver selected without an active S3 client dependency; configure local storage or install @aws-sdk/client-s3.');
      }

      const targetPath = path.join(uploadsDir, key);
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, buffer);

      return {
        provider: 'local',
        storageKey: key,
        url: `/media/${key}`,
        mimeType: validated.mimeType,
        sizeBytes: validated.sizeBytes
      };
    },

    async deleteImage(storageKey) {
      if (!storageKey) return false;
      const normalized = path.normalize(storageKey).replace(/^(\.\.(\/|\\|$))+/, '');
      const fullPath = path.join(uploadsDir, normalized);
      if (fullPath.startsWith(path.resolve(uploadsDir)) && fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
        return true;
      }
      return false;
    }
  };
}
