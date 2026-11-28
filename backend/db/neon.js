'use strict';

/**
 * Neon PostgreSQL connection + migration runner.
 * Neon is the authoritative database for KinMap. Local PostgreSQL is
 * wire-compatible, so the same code and migrations work in development.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const pg = require('pg');

const { DATABASE_URL, PGSSLMODE } = process.env;
const LOCAL_POSTGRES = 'postgresql://kinmap:kinmap@127.0.0.1:5432/kinmap';
const looksLikePostgres = (value) => /^postgres(ql)?:\/\//i.test(String(value || ''));
const invalidDatabaseUrl = Boolean(DATABASE_URL) && !looksLikePostgres(DATABASE_URL);

if (!DATABASE_URL) {
  console.warn('[kinmap][neon] DATABASE_URL is not set — using local PostgreSQL for development.');
}
if (invalidDatabaseUrl) {
  console.warn('[kinmap][neon] DATABASE_URL is not a PostgreSQL URL. Neon/Postgres is unavailable until it is corrected.');
}

function assertDatabaseUrl() {
  if (invalidDatabaseUrl) {
    throw new Error(
      'DATABASE_URL must be a PostgreSQL/Neon connection string. The configured value looks like Turso/libSQL; see backend/.env.example.'
    );
  }
}

const ssl = (() => {
  const mode = String(
    PGSSLMODE || (DATABASE_URL && /neon(\.tech|\.aws|database|\.)/i.test(DATABASE_URL) ? 'require' : 'prefer')
  ).toLowerCase();
  if (['disable', 'allow', 'prefer'].includes(mode)) return undefined;
  // Verify the hosted CA certificate by default. Operators may opt out only
  // explicitly (e.g. a self-signed internal proxy) via PGSSL_REJECT_UNAUTHORIZED=false.
  return { rejectUnauthorized: String(process.env.PGSSL_REJECT_UNAUTHORIZED || 'true') !== 'false' };
})();

// pg parses connection strings eagerly, so never hand it a libSQL/Turso URL.
const pool = new pg.Pool({
  connectionString: looksLikePostgres(DATABASE_URL) ? DATABASE_URL : LOCAL_POSTGRES,
  max: Number(process.env.PGPOOL_MAX || 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  ...(ssl ? { ssl } : {}),
});

pool.on('error', (err) => {
  console.error('[kinmap][neon] idle client error:', err.message);
});

async function query(text, params) {
  assertDatabaseUrl();
  return pool.query(text, params);
}

/** Run a callback inside a real SQL transaction. */
async function withTransaction(fn) {
  assertDatabaseUrl();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Execute SQL using a specific client (used inside withTransaction). */
function txQuery(client, text, params) {
  return client.query(text, params);
}

/**
 * Apply migrations in filename order with a durable ledger. Existing migrations
 * whose checksum changed are re-applied (all files are idempotent) and recorded
 * again; unchanged migrations are skipped on later starts.
 */
async function migrate() {
  assertDatabaseUrl();
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    filename TEXT PRIMARY KEY,
    checksum TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  const dir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  let applied = 0;
  let skipped = 0;
  for (const file of files) {
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    const checksum = crypto.createHash('sha256').update(sql).digest('hex');
    const { rows } = await pool.query('SELECT checksum FROM schema_migrations WHERE filename = $1', [file]);
    if (rows.length && rows[0].checksum === checksum) {
      skipped++;
      continue;
    }
    await pool.query(sql);
    await pool.query(
      `INSERT INTO schema_migrations (filename, checksum, applied_at)
       VALUES ($1, $2, now())
       ON CONFLICT (filename) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = now()`,
      [file, checksum]
    );
    applied++;
  }
  console.log(`[kinmap][neon] migrations applied: ${applied}, already current: ${skipped}`);
  return { applied, skipped };
}

async function health() {
  assertDatabaseUrl();
  const res = await pool.query('SELECT 1 AS ok');
  return res.rows[0]?.ok === 1;
}

async function close() {
  await pool.end();
  console.log('[kinmap][neon] connection pool closed');
}

module.exports = {
  pool, query, withTransaction, txQuery, migrate, health, close,
  isConfigured: () => looksLikePostgres(DATABASE_URL),
};
