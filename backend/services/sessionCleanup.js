'use strict';

/**
 * Bounded Neon-only cleanup of expired authentication revocations.
 *
 * Only rows whose `expires_at <= now()` are removed. An unexpired revocation
 * can never be deleted by this sweep, so shortening a token's lifetime never
 * re-enables a logged-out or password-reset session early.
 */
const repo = require('../repositories/NeonRepository');

const DEFAULT_INTERVAL_MS = 60 * 60 * 1000;
const MIN_INTERVAL_MS = 60 * 1000;
const MAX_INTERVAL_MS = 24 * 60 * 60 * 1000;

function cleanupIntervalMs() {
  const configured = Number(process.env.REVOKED_TOKEN_CLEANUP_INTERVAL_MS);
  if (!Number.isFinite(configured) || configured <= 0) return DEFAULT_INTERVAL_MS;
  return Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, Math.floor(configured)));
}

function cleanupEnabled() {
  return String(process.env.REVOKED_TOKEN_CLEANUP_ENABLED ?? 'true').toLowerCase() !== 'false';
}

async function cleanupExpiredRevocations() {
  const revoked = await repo.query(
    'DELETE FROM revoked_tokens WHERE expires_at IS NOT NULL AND expires_at <= now()'
  );
  const sessions = await repo.query(
    'DELETE FROM auth_sessions WHERE expires_at IS NOT NULL AND expires_at <= now()'
  );
  return { revokedTokens: revoked.rowCount || 0, sessions: sessions.rowCount || 0 };
}

/** Run one startup sweep and an unref'd bounded interval. Disabled by env flag. */
function startSessionCleanup() {
  if (!cleanupEnabled()) {
    console.log('[kinmap][sessions] expired revocation cleanup disabled by REVOKED_TOKEN_CLEANUP_ENABLED');
    return null;
  }

  const interval = cleanupIntervalMs();
  console.log(`[kinmap][sessions] expired revocation cleanup enabled (Neon-only startup sweep + every ${interval}ms)`);
  const sweep = () => {
    cleanupExpiredRevocations()
      .then(({ revokedTokens, sessions }) => {
        if (revokedTokens || sessions) {
          console.log(`[kinmap][sessions] removed ${revokedTokens} expired revocation(s) and ${sessions} expired session row(s)`);
        }
      })
      .catch((error) => console.warn('[kinmap][sessions] cleanup sweep failed:', error.message));
  };

  sweep();
  const timer = setInterval(sweep, interval);
  timer.unref?.();
  return timer;
}

module.exports = { cleanupEnabled, cleanupIntervalMs, cleanupExpiredRevocations, startSessionCleanup };
