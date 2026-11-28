'use strict';

const rateLimit = require('express-rate-limit');

const WINDOW_MS = 15 * 60 * 1000;
const envelope = (message) => ({ success: false, message });
const base = {
  windowMs: WINDOW_MS,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
};

/**
 * Explicit environment overrides are intended for local verification runs so
 * a long QA chain does not exhaust a shared localhost bucket. Defaults remain
 * the production-safe limits unless an override is supplied.
 */
function limitFromEnv(name, fallback) {
  const configured = Number(process.env[name]);
  return Number.isFinite(configured) && configured >= 1 ? Math.floor(configured) : fallback;
}

/** Failed credential checks only; successful logins/tokens do not consume it. */
const authLimiter = rateLimit({
  ...base,
  limit: limitFromEnv('AUTH_RATE_LIMIT', 20),
  skipSuccessfulRequests: true,
  message: envelope('Too many login attempts, please try again later.'),
});

/** Invite creation/acceptance and token previews are bearer-capability actions. */
const inviteLimiter = rateLimit({
  ...base,
  limit: limitFromEnv('INVITE_RATE_LIMIT', 60),
  message: envelope('Too many invitation requests, please try again later.'),
});

/** Public share reads/PDF/analysis: unauthenticated but slug/capability gated. */
const publicLimiter = rateLimit({
  ...base,
  limit: limitFromEnv('PUBLIC_RATE_LIMIT', 180),
  message: envelope('Too many public share requests, please try again later.'),
});

/** Authenticated tree sharing changes public visibility. */
const shareLimiter = rateLimit({
  ...base,
  limit: limitFromEnv('SHARE_RATE_LIMIT', 60),
  message: envelope('Too many sharing requests, please try again later.'),
});

/** Import validation/parsing is bounded but still expensive enough to throttle. */
const importLimiter = rateLimit({
  ...base,
  limit: limitFromEnv('IMPORT_RATE_LIMIT', 30),
  message: envelope('Too many import requests, please try again later.'),
});

module.exports = {
  authLimiter, inviteLimiter, publicLimiter, shareLimiter, importLimiter,
};
