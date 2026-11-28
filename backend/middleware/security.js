'use strict';

const { HttpError, badRequest, conflict } = require('../utils/errors');
const { sanitizeRequest } = require('../utils/validate');

/** Friendly development request log (no token / body logging). */
function requestLogger(req, res, next) {
  if (process.env.NODE_ENV !== 'test') {
    const started = Date.now();
    res.once('finish', () => {
      console.log(
        `[kinmap][http] ${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - started}ms`
      );
    });
  }
  next();
}

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

const CONNECTION_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT',
  'EPIPE', '08000', '08003', '08006', '57P01', '53300',
]);

function isConnectionError(err) {
  if (CONNECTION_CODES.has(err.code)) return true;
  const text = String(err.message || '').toLowerCase();
  return /database connection|connection refused|connection terminated|connection reset|too many connections|could not connect to/i.test(text);
}

function errorHandler(err, _req, res, _next) {
  if (res.headersSent) return;

  let status = err.status || err.statusCode || 500;
  let message = err.message || 'Internal Server Error';
  const errors = err.errors;
  const extra = {};
  const use = (factory, text) => {
    const mapped = factory(text);
    status = mapped.status;
    message = mapped.message;
  };

  if (err instanceof HttpError) {
    status = err.status;
  } else if (err.code === '23505') {
    // PostgreSQL unique violation.
    use(conflict, 'A record with this value already exists');
  } else if (err.code === '23503') {
    // PostgreSQL foreign-key violation.
    use(badRequest, 'Invalid reference: the related record does not exist');
  } else if (err.code === '22P02' || err.code === '22001') {
    // Invalid text representation / value too long.
    use(badRequest, 'Invalid input value');
  } else if (isConnectionError(err)) {
    status = 503;
    message = 'Database is temporarily unavailable — please try again shortly';
  } else if (err.name === 'ValidationError') {
    use(badRequest, Object.values(err.errors || {}).map((e) => e.message).join('; ') || message);
  } else if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError' || err.name === 'NotBeforeError') {
    status = 401;
    message = 'Invalid or expired authentication token';
  } else if (err.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    use(badRequest, 'Malformed JSON request body');
  } else if (err.type === 'entity.too.large') {
    status = 413;
    message = 'Request body is too large';
  }

  if (errors && !Array.isArray(errors) && typeof errors === 'object') extra.errors = Object.values(errors).map((e) => e.message || e);
  if (Array.isArray(errors)) extra.errors = errors;

  if (status >= 500) console.error('[kinmap][error]', err.stack || err);

  res.status(status).json({ success: false, message, ...extra });
}

module.exports = { sanitizeRequest, requestLogger, notFoundHandler, errorHandler };
