'use strict';

/**
 * Minimal in-memory multipart/form-data reader for the KinMap import endpoints.
 *
 * `multer` is intentionally not used: imports need one small JSON/.kinmap file,
 * so a bounded parser avoids another dependency while still enforcing a hard
 * size limit, an allowed file type, and a JSON-object payload. Parsed fields are
 * placed in `req.body` in the same shape as the existing JSON import contract
 * (`{ payload, title?, filename? }`), so the controller, validation and audit
 * path are shared by both content types.
 */
const { badRequest, payloadTooLarge } = require('../utils/errors');
const { sanitize } = require('../utils/validate');

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_BOUNDARY_LENGTH = 200;
const FILE_FIELDS = new Set(['file', 'payload', 'backup', 'upload']);
const TEXT_FIELDS = new Set(['title', 'filename']);
const ALLOWED_EXTENSIONS = /\.(kinmap|json)$/i;
const ALLOWED_MIME_TYPES = new Set([
  '', 'application/json', 'text/json', 'application/octet-stream',
  'application/x-kinmap', 'text/plain',
]);

function contentTypeParts(header) {
  return String(header || '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);
}

function boundaryFrom(header) {
  for (const part of contentTypeParts(header).slice(1)) {
    const match = /^boundary=(?:"([^"]+)"|(.+))$/i.exec(part);
    if (!match) continue;
    const boundary = match[1] || match[2] || '';
    if (!boundary || boundary.length > MAX_BOUNDARY_LENGTH || boundary.trim() !== boundary ||
        !/^[0-9a-zA-Z'()+_,\-./:=? ]+$/.test(boundary)) {
      throw badRequest('Invalid multipart boundary');
    }
    return boundary;
  }
  throw badRequest('multipart/form-data request is missing a boundary');
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) {
      reject(payloadTooLarge(`Import file is too large (max ${Math.floor(maxBytes / 1024 / 1024)} MB)`));
      return;
    }

    const chunks = [];
    let size = 0;
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
      req.off('aborted', onAborted);
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        req.pause();
        finish(payloadTooLarge(`Import file is too large (max ${Math.floor(maxBytes / 1024 / 1024)} MB)`));
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => finish(null, Buffer.concat(chunks, size));
    const onError = (error) => finish(badRequest(`Could not read import upload: ${error.message}`));
    const onAborted = () => finish(badRequest('Import upload was interrupted'));

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('aborted', onAborted);
  });
}

function headerValue(lines, name) {
  const line = lines.find((item) => item.toLowerCase().startsWith(`${name}:`));
  return line ? line.slice(name.length + 1).trim() : '';
}

function dispositionParameter(header, name) {
  const match = new RegExp(`(?:^|;)\\s*${name}="([^"]*)"`, 'i').exec(header);
  return match ? match[1] : '';
}

function parseParts(buffer, boundary) {
  const startMarker = Buffer.from(`--${boundary}`);
  const delimiter = Buffer.from(`\r\n--${boundary}`);
  if (!buffer.subarray(0, startMarker.length).equals(startMarker)) {
    throw badRequest('Malformed multipart import upload');
  }

  let cursor = startMarker.length;
  let markerEnd = buffer.subarray(cursor, cursor + 2).toString('latin1');
  if (markerEnd === '--') throw badRequest('Import upload does not contain a file');
  if (markerEnd !== '\r\n') throw badRequest('Malformed multipart import upload');
  cursor += 2;

  const parts = [];
  while (cursor < buffer.length) {
    const headerEnd = buffer.indexOf('\r\n\r\n', cursor, 'utf8');
    if (headerEnd < 0) throw badRequest('Malformed multipart import upload part');
    const lines = buffer.toString('utf8', cursor, headerEnd).split('\r\n');
    const disposition = headerValue(lines, 'content-disposition');
    const name = dispositionParameter(disposition, 'name').toLowerCase();
    const filename = dispositionParameter(disposition, 'filename');
    const contentType = headerValue(lines, 'content-type');

    const dataStart = headerEnd + 4;
    const next = buffer.indexOf(delimiter, dataStart);
    if (next < 0) throw badRequest('Malformed multipart import upload part');
    const data = buffer.subarray(dataStart, next);

    if (name) parts.push({ name, filename, contentType, data });
    const after = next + delimiter.length;
    markerEnd = buffer.subarray(after, after + 2).toString('latin1');
    if (markerEnd === '--') break;
    if (markerEnd !== '\r\n') throw badRequest('Malformed multipart boundary in import upload');
    cursor = after + 2;
  }
  return parts;
}

function safeFilename(value) {
  const base = String(value || '').split(/[\\/]/).pop().trim().slice(0, 255);
  if (!base || /[\u0000-\u001f\u007f]/.test(base)) {
    throw badRequest('Import file has an invalid filename');
  }
  if (!ALLOWED_EXTENSIONS.test(base)) {
    throw badRequest('Import file must be a .json or .kinmap file');
  }
  return base;
}

function parseImportFile(part) {
  const mime = String(part.contentType || '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(mime)) {
    throw badRequest(`Unsupported import file type: ${mime || 'unknown'}`);
  }

  const text = part.data.toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (text.includes('\u0000') || !text.startsWith('{')) {
    throw badRequest('Import file must contain a KinMap JSON object');
  }
  try {
    return JSON.parse(text);
  } catch (_) {
    throw badRequest('Import file is not valid JSON');
  }
}

async function parseImportUpload(req) {
  const parts = contentTypeParts(req.headers['content-type']);
  if (parts[0].toLowerCase() !== 'multipart/form-data') return false;
  const boundary = boundaryFrom(req.headers['content-type']);
  const buffer = await readBody(req, MAX_UPLOAD_BYTES);
  const parsed = parseParts(buffer, boundary);

  let file = null;
  const fields = {};
  for (const part of parsed) {
    if (part.filename || FILE_FIELDS.has(part.name)) {
      if (file) throw badRequest('Upload exactly one import file');
      file = { ...part, filename: safeFilename(part.filename || `${part.name}.json`) };
    } else if (TEXT_FIELDS.has(part.name)) {
      fields[part.name] = part.data.toString('utf8').trim().slice(0, part.name === 'title' ? 150 : 255);
    }
  }
  if (!file) throw badRequest('Import upload is missing a .json or .kinmap file');

  const payload = parseImportFile(file);
  try {
    req.body = sanitize({
      payload,
      filename: fields.filename || file.filename,
      ...(fields.title ? { title: fields.title } : {}),
    });
  } catch (error) {
    if (error instanceof RangeError) throw badRequest('Import file is nested too deeply');
    throw error;
  }
  return true;
}

/** Express middleware: no-op for JSON, parses/bounds multipart uploads otherwise. */
function multipartImport(req, _res, next) {
  parseImportUpload(req).then(() => next(), next);
}

module.exports = multipartImport;
module.exports.multipartImport = multipartImport;
module.exports.MAX_UPLOAD_BYTES = MAX_UPLOAD_BYTES;
