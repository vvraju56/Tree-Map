'use strict';

/**
 * Turso (libSQL) archival store.
 * Append-only historical snapshots, backup/recovery metadata and explicitly
 * labelled read-only fallback datasets. NEVER authoritative for relationships.
 */
const fs = require('node:fs');
const path = require('node:path');
const { createClient } = require('@libsql/client');

const localArchive = path.join(__dirname, '..', '.data', 'turso-archive.db');
const url = process.env.TURSO_DATABASE_URL || `file:${localArchive}`;
const authToken = process.env.TURSO_AUTH_TOKEN || undefined;

// The local libSQL driver needs its parent directory to exist before opening.
if (url.startsWith('file:')) {
  fs.mkdirSync(path.dirname(url.slice(5)), { recursive: true });
}

const client = createClient({ url, authToken });

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS archived_snapshots (
     id TEXT PRIMARY KEY,
     tree_id TEXT NOT NULL,
     source_version INTEGER NOT NULL,
     title TEXT,
     payload TEXT NOT NULL,
     archived_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
   )`,
  `CREATE INDEX IF NOT EXISTS idx_archive_tree ON archived_snapshots(tree_id, source_version DESC)`,
  `CREATE TABLE IF NOT EXISTS backup_metadata (
     id TEXT PRIMARY KEY,
     tree_id TEXT,
     event_type TEXT NOT NULL,
     source_version INTEGER NOT NULL,
     details TEXT NOT NULL DEFAULT '{}',
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
   )`,
  `CREATE TABLE IF NOT EXISTS fallback_datasets (
     id TEXT PRIMARY KEY,
     tree_id TEXT NOT NULL,
     label TEXT NOT NULL,
     payload TEXT NOT NULL,
     source_version INTEGER NOT NULL,
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
   )`,
];

async function init() {
  for (const statement of SCHEMA) await client.execute(statement);
  console.log(`[kinmap][turso] archive ready (${url})`);
}

const STALE = { applied: false, reason: 'newer-or-equal-version-exists' };
const INVALID_VERSION = { applied: false, reason: 'invalid-version' };

/**
 * Turso is archival only. Every write needs a real, positive integer version;
 * missing/NaN/zero versions are a projection bug and must be reported as a
 * failure by the outbox worker, not silently filed as a benign stale skip.
 */
function realVersion(version) {
  const value = Number(version);
  return Number.isInteger(value) && value > 0 ? value : null;
}

/** Newest archived version already stored for a tree (0 when none exists). */
async function newestArchivedVersion(treeId) {
  const res = await client.execute({
    sql: `SELECT MAX(source_version) AS version FROM archived_snapshots WHERE tree_id = ?`,
    args: [treeId],
  });
  return Number(res.rows[0]?.version || 0);
}

/** Append an archival snapshot; an older event can never replace a newer one. */
async function archiveSnapshot({ id, treeId, version, title, payload }) {
  const checked = realVersion(version);
  if (!checked) return INVALID_VERSION;
  const [byId, treeMax] = await Promise.all([
    client.execute({ sql: 'SELECT source_version FROM archived_snapshots WHERE id = ?', args: [id] }),
    newestArchivedVersion(treeId),
  ]);
  const sameIdVersion = Number(byId.rows[0]?.source_version || 0);
  if (sameIdVersion >= checked || treeMax > checked) return STALE;
  await client.execute({
    sql: `INSERT INTO archived_snapshots (id, tree_id, source_version, title, payload)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET source_version = excluded.source_version,
            title = excluded.title, payload = excluded.payload, archived_at = CURRENT_TIMESTAMP`,
    args: [id, treeId, checked, title || '', JSON.stringify(payload)],
  });
  return { applied: true };
}

async function recordBackup({ id, treeId, eventType, version, details = {} }) {
  const checked = realVersion(version);
  if (!checked) return INVALID_VERSION;
  const [archiveMax, metadata] = await Promise.all([
    newestArchivedVersion(treeId || ''),
    client.execute({
      sql: 'SELECT MAX(source_version) AS version FROM backup_metadata WHERE tree_id = ?',
      args: [treeId || null],
    }),
  ]);
  if (archiveMax > checked || Number(metadata.rows[0]?.version || 0) > checked) return STALE;
  await client.execute({
    sql: `INSERT OR IGNORE INTO backup_metadata (id, tree_id, event_type, source_version, details)
          VALUES (?, ?, ?, ?, ?)`,
    args: [id, treeId || null, eventType, checked, JSON.stringify(details)],
  });
  return { applied: true };
}

/** Persist an explicitly labelled, read-only fallback dataset. */
async function writeFallback({ id, treeId, label, payload, version }) {
  const checked = realVersion(version);
  if (!checked) return INVALID_VERSION;
  const [byId, treeMax] = await Promise.all([
    client.execute({ sql: 'SELECT source_version FROM fallback_datasets WHERE id = ?', args: [id] }),
    client.execute({
      sql: 'SELECT MAX(source_version) AS version FROM fallback_datasets WHERE tree_id = ?',
      args: [treeId],
    }),
  ]);
  if (Number(byId.rows[0]?.source_version || 0) > checked
    || Number(treeMax.rows[0]?.version || 0) > checked) return STALE;
  await client.execute({
    sql: `INSERT INTO fallback_datasets (id, tree_id, label, payload, source_version)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET label = excluded.label, payload = excluded.payload,
            source_version = excluded.source_version, created_at = CURRENT_TIMESTAMP`,
    args: [id, treeId, label || 'KinMap archive', JSON.stringify(payload), checked],
  });
  return { applied: true };
}

/** Read-only fallback. Callers MUST label responses sourced from here as archive data. */
async function readFallback(treeId) {
  const res = await client.execute({
    sql: 'SELECT * FROM fallback_datasets WHERE tree_id = ? ORDER BY source_version DESC LIMIT 1',
    args: [treeId],
  });
  const row = res.rows[0];
  if (!row) return null;
  let payload = row.payload;
  try { payload = JSON.parse(payload); } catch { /* keep raw */ }
  return { id: row.id, treeId: row.tree_id, label: row.label, version: row.source_version, payload, source: 'archive' };
}

async function health() {
  await client.execute('SELECT 1');
  return true;
}

module.exports = {
  client, init, archiveSnapshot, recordBackup, writeFallback, readFallback, health,
};
