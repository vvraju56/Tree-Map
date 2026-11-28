'use strict';

/**
 * Session ledger helpers (Neon only).
 *
 * Every JWT issued by signToken() gets a row here keyed by the SHA-256 hash of
 * its random `jti`. A password change can therefore revoke *all* other live
 * sessions, not merely the token making the request. The hash is the same key
 * used by `revoked_tokens`, so the REST and Socket.io revocation checks work
 * without ever persisting a raw token.
 */
const crypto = require('node:crypto');
const repo = require('../repositories/NeonRepository');

const tokenHash = (jti) => crypto.createHash('sha256').update(String(jti)).digest('hex');

/** Record a newly signed token before it is handed to the client. */
async function openSession({ jti, userId, expiresAt }) {
  if (!jti || !userId || !expiresAt) return { tracked: false };
  await repo.query(
    `INSERT INTO auth_sessions (token_hash, user_id, expires_at)
     VALUES ($1, $2, $3)
     ON CONFLICT (token_hash) DO UPDATE SET
       expires_at = EXCLUDED.expires_at, revoked_at = NULL`,
    [tokenHash(jti), String(userId), expiresAt]
  );
  return { tracked: true, tokenHash: tokenHash(jti) };
}

/** Idempotent revocation of one presented jti (the logout path). */
async function revokeTokenByJti({ jti, userId = null, expiresAt = null }) {
  if (!jti) return { applied: false, reason: 'legacy-token' };
  const hash = tokenHash(jti);
  return repo.withTransaction(async (client) => {
    const { rowCount } = await client.query(
      `INSERT INTO revoked_tokens (token_hash, user_id, expires_at)
       VALUES ($1, $2, COALESCE($3, now() + interval '7 days'))
       ON CONFLICT (token_hash) DO NOTHING`,
      [hash, userId || null, expiresAt || null]
    );
    await client.query(
      'UPDATE auth_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL',
      [hash]
    );
    return { applied: rowCount > 0, alreadyRevoked: rowCount === 0, tokenHash: hash };
  });
}

/**
 * Revoke every live session of a user except the optional current jti.
 * Returns the hashed JTIs written to `revoked_tokens` as verifiable evidence.
 */
async function revokeAllUserSessions(userId, { exceptJti = null } = {}) {
  if (!userId) return { revoked: 0, tokenHashes: [] };
  const keepHash = exceptJti ? tokenHash(exceptJti) : null;
  return repo.withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT token_hash, expires_at FROM auth_sessions
        WHERE user_id = $1 AND revoked_at IS NULL
          AND (expires_at IS NULL OR expires_at > now())`,
      [String(userId)]
    );
    const targeted = rows.filter((row) => row.token_hash !== keepHash);
    for (const row of targeted) {
      await client.query(
        `INSERT INTO revoked_tokens (token_hash, user_id, expires_at)
         VALUES ($1, $2, COALESCE($3, now() + interval '7 days'))
         ON CONFLICT (token_hash) DO NOTHING`,
        [row.token_hash, String(userId), row.expires_at || null]
      );
    }
    if (targeted.length) {
      await client.query(
        `UPDATE auth_sessions SET revoked_at = now()
          WHERE user_id = $1 AND revoked_at IS NULL AND token_hash = ANY($2::text[])`,
        [String(userId), targeted.map((row) => row.token_hash)]
      );
    }
    return { revoked: targeted.length, tokenHashes: targeted.map((row) => row.token_hash) };
  });
}

module.exports = { tokenHash, openSession, revokeTokenByJti, revokeAllUserSessions };
