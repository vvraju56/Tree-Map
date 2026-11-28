/**
 * Shared helpers for KinMap QA scripts.
 *
 * These helpers talk to the running Express API and the authoritative Neon
 * database. They do not stub responses or simulate success.
 */
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const { Pool } = require('pg');
const jwt = require('jsonwebtoken');

export const BASE = (process.env.API_BASE || 'http://localhost:5000/api').replace(/\/$/, '');
export const DATABASE_URL = process.env.DATABASE_URL || 'postgresql://kinmap:kinmap@127.0.0.1:5432/kinmap';
export const PGSSLMODE = process.env.PGSSLMODE || 'disable';
export const JWT_SECRET = process.env.JWT_SECRET || 'local-development-secret-change-me';
export const ADMIN_EMAIL = process.env.MAIN_ADMIN_EMAIL || 'admin@kinmap.app';
export const ADMIN_PASSWORD = process.env.MAIN_ADMIN_PASSWORD || 'admin123456';
export const STAMP = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;

const RESULT_DIR = process.env.QA_RESULT_DIR || join(process.cwd(), 'logs', 'qa-results');
mkdirSync(RESULT_DIR, { recursive: true });

const results = [];
const waits = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const unique = (prefix) => `${prefix}-${STAMP}`;

function normalizeMeta(detail) {
  if (detail && typeof detail === 'object') return detail;
  return { detail: detail === undefined ? '' : String(detail) };
}

function record(entry) {
  results.push(entry);
  const target = process.env.QA_RESULT_FILE
    ? join(RESULT_DIR, process.env.QA_RESULT_FILE)
    : join(RESULT_DIR, 'qa-results.jsonl');
  appendFileSync(target, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, 'utf8');
  return entry;
}

export function check(id, label, condition, detail = '') {
  const meta = normalizeMeta(detail);
  const ok = Boolean(condition);
  const entry = record({
    id,
    label,
    status: ok ? 'PASS' : 'FAIL',
    expected: meta.expected ?? 'condition is true',
    actual: meta.actual ?? (ok ? 'condition true' : String(condition)),
    detail: meta.detail || '',
    evidence: meta.evidence || '',
    files: meta.files || [],
    fix: meta.fix || '',
    retest: meta.retest || '',
  });
  const suffix = [
    entry.detail,
    entry.evidence ? `evidence=${entry.evidence}` : '',
    entry.files.length ? `files=${entry.files.join(',')}` : '',
  ].filter(Boolean).join(' | ');
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label}${suffix ? ` (${suffix})` : ''}`);
  return ok;
}

export function skip(id, label, reason) {
  const entry = record({
    id,
    label,
    status: 'SKIP',
    expected: 'executed',
    actual: reason,
    detail: reason,
    evidence: '',
    files: [],
  });
  console.log(`SKIP ${id} ${label} (${reason})`);
  return entry;
}

export function notImplemented(id, label, reason) {
  const entry = record({
    id,
    label,
    status: 'NOT IMPLEMENTED',
    expected: 'implemented behavior',
    actual: reason,
    detail: reason,
    evidence: '',
    files: [],
  });
  console.log(`NOT IMPLEMENTED ${id} ${label} (${reason})`);
  return entry;
}

export function info(label, value) {
  const text = value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value);
  console.log(`INFO ${label}${text ? ` — ${text}` : ''}`);
}

export function finish(name) {
  const counts = results.reduce((acc, entry) => {
    acc[entry.status] = (acc[entry.status] || 0) + 1;
    return acc;
  }, {});
  const executed = results.filter((r) => r.status === 'PASS' || r.status === 'FAIL').length;
  console.log(`\n${name} summary: ${executed} executed, ${counts.PASS || 0} passed, ${counts.FAIL || 0} failed, ${counts.SKIP || 0} skipped, ${counts['NOT IMPLEMENTED'] || 0} not implemented`);
  const safeName = name.replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
  writeFileSync(join(RESULT_DIR, `${safeName}.summary.json`), JSON.stringify({
    name,
    counts,
    executed,
    results,
  }, null, 2), 'utf8');
  if (counts.FAIL) process.exitCode = 1;
  return counts;
}

export async function api(path, {
  method = 'GET', token, body, headers = {}, expect, raw = false,
} = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: raw ? body : JSON.stringify(body) } : {}),
  });
  const contentType = res.headers.get('content-type') || '';
  let data;
  if (contentType.includes('json')) data = await res.json();
  else if (contentType.includes('text')) data = await res.text();
  else data = Buffer.from(await res.arrayBuffer());
  if (expect !== undefined) {
    check(`HTTP-${method}-${path}`, `HTTP ${expect} for ${method} ${path}`, res.status === expect, {
      expected: `HTTP ${expect}`,
      actual: `HTTP ${res.status}`,
      detail: data?.message ? String(data.message) : '',
    });
  }
  return { status: res.status, data, headers: res.headers };
}

export async function expectStatus(id, label, path, options, expected) {
  const result = await api(path, options);
  check(id, label, result.status === expected, {
    expected: `HTTP ${expected}`,
    actual: `HTTP ${result.status}${result.data?.message ? ` (${result.data.message})` : ''}`,
  });
  return result;
}

export const pg = new Pool({
  connectionString: DATABASE_URL,
  ssl: PGSSLMODE === 'disable' ? undefined : { rejectUnauthorized: PGSSLMODE === 'verify-full' },
});

export async function close() {
  await pg.end();
}

export async function pgOne(sql, params = []) {
  const { rows } = await pg.query(sql, params);
  return rows[0] || null;
}

export async function pgCount(sql, params = []) {
  const row = await pgOne(sql, params);
  return Number(row?.n || 0);
}

export async function pgAll(sql, params = []) {
  const { rows } = await pg.query(sql, params);
  return rows;
}

export async function waitForPg(label, sql, params, predicate = () => true, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const row = await pgOne(sql, params);
    if (row && predicate(row)) return row;
    await waits(150);
  }
  check(`WAIT-${label}`, label, false, {
    expected: 'authoritative row observed',
    actual: 'timed out',
  });
  return null;
}

export async function registerUser(prefix = 'qa') {
  const email = `${prefix}-${STAMP}@example.com`;
  const result = await api('/auth/register', {
    method: 'POST',
    body: { name: `${prefix} ${STAMP}`, email, password: 'QaPassw0rd!' },
  });
  if (result.status !== 201) throw new Error(`register failed: ${result.status} ${JSON.stringify(result.data)}`);
  return { token: result.data.token, user: result.data.user, email };
}

export async function loginUser(email, password = 'QaPassw0rd!') {
  const result = await api('/auth/login', { method: 'POST', body: { email, password } });
  if (result.status !== 200) throw new Error(`login failed: ${result.status} ${JSON.stringify(result.data)}`);
  return { token: result.data.token, user: result.data.user };
}

export async function createTree(token, title) {
  const result = await api('/trees', { method: 'POST', token, body: { title } });
  if (result.status !== 201) throw new Error(`tree create failed: ${result.status} ${JSON.stringify(result.data)}`);
  return result.data.tree;
}

export async function deleteTree(token, treeId) {
  return api(`/trees/${treeId}`, { method: 'DELETE', token });
}

export async function addMember(token, treeId, person) {
  const result = await api('/members', { method: 'POST', token, body: { treeId, ...person } });
  if (result.status !== 201) throw new Error(`member create failed: ${result.status} ${JSON.stringify(result.data)}`);
  return result.data.person;
}

export async function addFamily(token, payload) {
  return api('/relationships/add-family', { method: 'POST', token, body: payload });
}

export async function listPeople(token, treeId) {
  const result = await api(`/trees/${treeId}/people`, { token });
  return result.data?.people || [];
}

export async function listRelationships(token, treeId) {
  const result = await api(`/trees/${treeId}/relationships`, { token });
  return result.data?.relationships || [];
}

export function expiredToken(userId = 'expired-user') {
  return jwt.sign({ id: userId, role: 'user', jti: `expired-${STAMP}` }, JWT_SECRET, { expiresIn: '-1h' });
}

export async function wait(ms) { await waits(ms); }
