'use strict';

/** Small HTTP-aware error used by controllers and access helpers. */
class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.details = extra.details;
    this.errors = extra.errors;
  }
}

const badRequest = (message, extra) => new HttpError(400, message, extra);
const payloadTooLarge = (message = 'Request body is too large') => new HttpError(413, message);
const unauthorized = (message = 'Authentication required') => new HttpError(401, message);
const forbidden = (message = 'You do not have permission to do that') => new HttpError(403, message);
const notFound = (message = 'Resource not found') => new HttpError(404, message);
const conflict = (message, extra) => new HttpError(409, message, extra);

module.exports = {
  HttpError, badRequest, payloadTooLarge, unauthorized, forbidden, notFound, conflict,
};
