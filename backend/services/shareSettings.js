'use strict';

/**
 * Public-share expiry helpers. Neon's `public_shares.expires_at` is the single
 * authoritative value; Mongo/Turso never decide whether a link is live.
 */
const repo = require('../repositories/NeonRepository');
const { HttpError, badRequest } = require('../utils/errors');

// Require an explicit offset/Z so two clients never interpret the same string
// in different time zones. Date-only values are intentionally rejected.
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Parse the `expiresAt` share setting.
 *   undefined → leave the existing value untouched
 *   null      → clear the expiry (share never expires)
 *   ISO string in the future → normalized UTC ISO string
 * Anything else is a 400, before any share write happens.
 */
function parseShareExpiry(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string' || !ISO_WITH_ZONE.test(value)) {
    throw badRequest('expiresAt must be an ISO 8601 date/time with a time zone, a future value, or null');
  }
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds) || milliseconds <= Date.now()) {
    throw badRequest('expiresAt must be a valid ISO 8601 date/time in the future, or null');
  }
  return new Date(milliseconds).toISOString();
}

/** Persist expiry on the share row created/updated by `setTreeShare`. */
async function setShareExpiry(treeId, expiresAt, version) {
  return repo.withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE public_shares
          SET expires_at = $2, version = GREATEST(version, $3), updated_at = now()
        WHERE tree_id = $1
        RETURNING expires_at`,
      [treeId, expiresAt, Math.max(1, Number(version) || 1)]
    );
    if (!rows.length) return { applied: false, reason: 'no-share-row', expiresAt: null };
    return {
      applied: true,
      expiresAt: rows[0].expires_at ? new Date(rows[0].expires_at).toISOString() : null,
    };
  });
}

/**
 * Reject expired links before any tree/people/relationship data is read.
 * 410 Gone is used so clients can distinguish "expired" from "never existed".
 */
async function assertShareActive(treeId) {
  const share = await repo.getPublicShare(treeId);
  if (!share?.expiresAt) return share;
  if (new Date(share.expiresAt).getTime() <= Date.now()) {
    throw new HttpError(410, 'This shared link has expired');
  }
  return share;
}

module.exports = { parseShareExpiry, setShareExpiry, assertShareActive };
