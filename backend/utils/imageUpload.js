'use strict';

/** Shared validation for user-supplied images before they reach Firebase Storage. */

const { badRequest } = require('./errors');

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PHOTO_URL_LENGTH = 2048;
const MIME_TO_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
};

/** Verify magic bytes so a renamed executable cannot be uploaded as an image. */
function hasExpectedSignature(buffer, contentType) {
  if (contentType === 'image/png') {
    return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (contentType === 'image/jpeg' || contentType === 'image/jpg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (contentType === 'image/webp') {
    return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  }
  return false;
}

/**
 * Parse and validate a data URL. Returns { buffer, contentType, extension } or
 * throws a plain Error with a user-safe message (controllers map to 400).
 */
function parseImageDataUrl(value, maxBytes = MAX_IMAGE_BYTES) {
  const source = String(value || '');
  const match = source.match(/^data:(image\/(png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) throw new Error('A PNG, JPEG or WebP data URL is required');
  const contentType = match[1].toLowerCase();
  const buffer = Buffer.from(match[3].replace(/\s/g, ''), 'base64');
  if (!buffer.length || buffer.length > maxBytes) {
    throw new Error(`Image must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))} MB`);
  }
  // Reject data that decodes far below its declared size (malformed payloads).
  if (buffer.length < 16) throw new Error('Image data is too small to be valid');
  if (!hasExpectedSignature(buffer, contentType)) {
    throw new Error('The decoded file does not match its declared image type');
  }
  return { buffer, contentType, extension: MIME_TO_EXT[contentType] || 'jpg' };
}

/**
 * Generic create/update paths persist references, never image bytes. Only
 * absolute HTTP(S) URLs (or null/empty to clear) are accepted here; data URLs
 * must go through `parseImageDataUrl` + the dedicated photo endpoints.
 */
function assertPhotoUrl(value, fieldName = 'photo') {
  if (value === null || value === undefined || value === '') return value ?? null;
  if (typeof value !== 'string') {
    throw badRequest(`${fieldName} must be an HTTP(S) URL or empty`);
  }
  const url = value.trim();
  if (!url) return '';
  if (url.length > MAX_PHOTO_URL_LENGTH) {
    throw badRequest(`${fieldName} must be at most ${MAX_PHOTO_URL_LENGTH} characters`);
  }
  if (/[\u0000-\u001f\u007f]/.test(url)) {
    throw badRequest(`${fieldName} contains invalid characters`);
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch (_) {
    throw badRequest(`${fieldName} must be an HTTP(S) URL; inline base64 is not stored`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw badRequest(`${fieldName} must be an HTTP(S) URL; inline base64 is not stored`);
  }
  return url;
}

/** Boolean form for declarative route validation. */
function isValidPhotoUrl(value) {
  try {
    assertPhotoUrl(value);
    return true;
  } catch (_) {
    return false;
  }
}

/** Only delete Storage objects created by KinMap, never third-party URLs. */
function isKinMapPhotoUrl(url, bucketName) {
  if (!url || typeof url !== 'string') return false;
  return /(^|\/)storage\.googleapis\.com\//.test(url)
    && (!bucketName || url.includes(`/${bucketName}/`))
    && /\/(profiles|trees)\//.test(url);
}

module.exports = {
  parseImageDataUrl,
  isKinMapPhotoUrl,
  assertPhotoUrl,
  isValidPhotoUrl,
  MAX_IMAGE_BYTES,
  MAX_PHOTO_URL_LENGTH,
};
