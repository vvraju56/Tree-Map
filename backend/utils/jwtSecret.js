'use strict';

/**
 * Single source of truth for the JWT signing secret.
 * Production fails closed: a missing or weak secret is a startup/config error,
 * never a silent fallback to a secret published in source control.
 */
const DEV_SECRET = 'kinmap-development-secret-change-me';

function jwtSecret() {
  const configured = process.env.JWT_SECRET;
  if (configured && String(configured).length >= 16) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be set to at least 16 characters in production');
  }
  return configured || DEV_SECRET;
}

module.exports = { jwtSecret };
