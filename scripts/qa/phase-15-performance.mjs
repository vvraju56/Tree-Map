/**
 * QA phase 15 — live performance measurements against the running API.
 *
 * All durations are wall-clock Date.now() deltas and are included in check
 * evidence. Thresholds are explicit. Analysis is measured on a supported
 * 11-hop subchain of the 500-person fixture because the engine's documented
 * BFS cap is 14 hops; the unsupported 499-hop limit is recorded as INFO, not
 * reported as a pass.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  api, check, notImplemented, info, finish, close, wait, unique, STAMP,
  registerUser, loginUser, deleteTree, pgAll, pgCount, ADMIN_EMAIL, ADMIN_PASSWORD,
} from './lib.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PEOPLE = 500;
// Sanitization allows up to 5,000 people; 500 rows on hosted Neon includes
// transaction and projection-outbox work, so 30s is a realistic local ceiling.
const IMPORT_THRESHOLD_MS = 30000;
const RELATIONSHIP_THRESHOLD_MS = 2000;
const trees = [];
const userIds = [];
let ownerToken = null;
let adminToken = null;

const brief = (value) => {
  try { return String(JSON.stringify(value)).slice(0, 800); } catch { return String(value).slice(0, 800); }
};
const p95 = (samples) => [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1];

async function apiRetry(path, options, attempts = 3) {
  let lastError;
  for (let index = 0; index < attempts; index += 1) {
    try { return await api(path, options); } catch (error) {
      lastError = error;
      if (index < attempts - 1) await wait(700);
    }
  }
  throw lastError;
}

function multipart(boundary) {
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="oversize.kinmap"\r\n`
    + 'Content-Type: application/json\r\n\r\n'
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return Buffer.concat([head, Buffer.alloc(10 * 1024 * 1024 + 64, 0x7b), tail]);
}

async function cleanup() {
  for (const treeId of trees.splice(0)) {
    try { if (ownerToken) await deleteTree(ownerToken, treeId); } catch { /* best effort */ }
  }
  try {
    if (!adminToken) adminToken = (await loginUser(ADMIN_EMAIL, ADMIN_PASSWORD)).token;
    for (const userId of userIds.splice(0)) {
      try { await api(`/admin/users/${userId}`, { method: 'DELETE', token: adminToken }); } catch { /* best effort */ }
    }
  } catch { /* admin cleanup is best effort */ }
}

async function main() {
  info('phase', '15 performance');

  const healthSamples = [];
  for (let index = 0; index < 20; index += 1) {
    const started = Date.now();
    const result = await api('/health');
    healthSamples.push({ ms: Date.now() - started, status: result.status });
  }
  const healthP95 = p95(healthSamples.map((sample) => sample.ms));
  check('PERF-001', 'GET /health p95 is under 500ms over 20 sequential requests',
    healthSamples.every((sample) => sample.status === 200) && healthP95 < 500, {
      expected: '20 × HTTP 200 and p95 < 500ms',
      actual: `p95=${healthP95}ms, statuses=${[...new Set(healthSamples.map((s) => s.status))].join(',')}`,
      evidence: `samples_ms=${healthSamples.map((s) => s.ms).join(',')}`,
    });

  const owner = await registerUser('p15-owner');
  ownerToken = owner.token;
  userIds.push(String(owner.user.id));

  const people = Array.from({ length: PEOPLE }, (_, index) => ({
    id: `perf-person-${index + 1}`,
    originalName: `Qa15 Person ${index + 1} ${STAMP}`,
    position: { x: (index % 20) * 220, y: Math.floor(index / 20) * 140 },
  }));
  const relationships = Array.from({ length: PEOPLE - 1 }, (_, index) => ({
    personA: `perf-person-${index + 1}`,
    personB: `perf-person-${index + 2}`,
    relationshipType: 'father',
    parentRole: 'father',
    lineage: 'paternal',
    kind: 'blood',
  }));
  const payload = {
    format: 'kinmap',
    schemaVersion: 1,
    tree: { title: `Qa15 Bulk ${STAMP}`, description: '500-person performance fixture' },
    people,
    relationships,
  };

  const importStarted = Date.now();
  const imported = await api('/trees/import', {
    method: 'POST', token: ownerToken,
    body: { title: payload.tree.title, filename: `${unique('p15-bulk')}.kinmap`, payload },
  });
  const importMs = Date.now() - importStarted;
  const treeId = imported.data?.tree?.id;
  if (treeId) trees.push(treeId);
  const dbPeople = treeId ? await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [treeId]) : 0;
  const dbRelationships = treeId
    ? await pgCount('SELECT count(*)::int AS n FROM relationships WHERE tree_id = $1', [treeId])
    : 0;
  check('PERF-002', `bulk import of ${PEOPLE} people completes under ${IMPORT_THRESHOLD_MS}ms`,
    imported.status === 201 && Boolean(treeId) && dbPeople === PEOPLE && dbRelationships === PEOPLE - 1
      && importMs < IMPORT_THRESHOLD_MS, {
        expected: `HTTP 201, ${PEOPLE} people + ${PEOPLE - 1} relationships in Neon, < ${IMPORT_THRESHOLD_MS}ms`,
        actual: `importMs=${importMs}, people=${dbPeople}, relationships=${dbRelationships}, status=${imported.status}`,
        evidence: `threshold_ms=${IMPORT_THRESHOLD_MS}`,
      });

  if (treeId) {
    const peopleStarted = Date.now();
    const listed = await api(`/trees/${treeId}/people`, { token: ownerToken });
    const listMs = Date.now() - peopleStarted;
    check('PERF-003', 'GET /trees/:id/people for 500 people is under 1000ms',
      listed.status === 200 && listed.data?.people?.length === PEOPLE && listMs < 1000, {
        expected: 'HTTP 200 with 500 people in < 1000ms',
        actual: `${listMs}ms, people=${listed.data?.people?.length}, status=${listed.status}`,
      });

    // The engine intentionally caps BFS at 14 hops. Measure analysis on a
    // supported 11-hop window inside the 500-person tree, not on the full
    // 499-hop chain which cannot be reported as found by design.
    const CHAIN_WINDOW = 12;
    const names = Array.from({ length: CHAIN_WINDOW }, (_, index) =>
      `Qa15 Person ${PEOPLE - CHAIN_WINDOW + index + 1} ${STAMP}`);
    const chainRows = await pgAll(
      'SELECT id, original_name FROM people WHERE tree_id = $1 AND original_name = ANY($2::text[])',
      [treeId, names]
    );
    const firstId = chainRows.find((row) => row.original_name === names[0])?.id;
    const lastId = chainRows.find((row) => row.original_name === names[names.length - 1])?.id;
    const findStarted = Date.now();
    const analysis = firstId && lastId
      ? await apiRetry(`/relationships/find?personA=${lastId}&personB=${firstId}`, { token: ownerToken })
      : { status: 0, data: {} };
    const findMs = Date.now() - findStarted;
    check('PERF-004', '/relationships/find on a supported 11-hop chain is under 2000ms',
      analysis.status === 200 && analysis.data?.result?.found === true && findMs < RELATIONSHIP_THRESHOLD_MS, {
        expected: 'HTTP 200, found=true, < 2000ms on an 11-hop chain inside the 500-person tree',
        actual: `${findMs}ms, status=${analysis.status}, found=${analysis.data?.result?.found}, nodes=${chainRows.length}`,
        evidence: `bfs_cap_hops=14; full_chain_hops=${PEOPLE - 1} (outside the supported cap and not claimed)`,
      });
  } else {
    notImplemented('PERF-003', 'GET /trees/:id/people for 500 people is under 1000ms',
      'Bulk import did not return a tree id, so the 500-person fixture is unavailable');
    notImplemented('PERF-004', '/relationships/find on a 500-person chain is under 2000ms',
      'Bulk import did not return a tree id, so the 500-person chain is unavailable');
  }

  const concurrentStarted = Date.now();
  const concurrent = await Promise.all(Array.from({ length: 20 }, () => api('/health')));
  const concurrentMs = Date.now() - concurrentStarted;
  const statuses = concurrent.map((result) => result.status);
  check('PERF-005', '20 concurrent GET /health requests all succeed without 429',
    statuses.every((status) => status === 200), {
      expected: '20 × HTTP 200, zero 429 responses',
      actual: `elapsed=${concurrentMs}ms, statuses=${brief([...new Set(statuses)])}`,
    });

  const buildCommand = process.platform === 'win32'
    ? { command: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', 'npm run build'] }
    : { command: 'npm', args: ['run', 'build'] };
  const build = spawnSync(buildCommand.command, buildCommand.args, {
    cwd: ROOT, encoding: 'utf8', timeout: 300000,
    env: { ...process.env, NODE_ENV: 'production' },
  });
  const buildOutput = `${build.stdout || ''}\n${build.stderr || ''}`;
  const advisory = buildOutput.split('\n').filter((line) => /chunk|bundle/i.test(line)
    && /larger|exceed|warning|500\s*kb|advisory/i.test(line)).slice(0, 8).join(' | ').trim();
  check('PERF-006', 'frontend production build completes and chunk-size advisory is captured',
    build.status === 0, {
      expected: 'npm run build exits 0; advisory text recorded (advisories are not failures)',
      actual: `exit=${build.status}, outputChars=${buildOutput.length}${build.error ? `, error=${build.error.message}` : ''}`,
      evidence: advisory || 'no chunk-size advisory emitted by this build',
    });

  const boundary = `----Qa15${STAMP.replace(/[^a-zA-Z0-9]/g, '')}`;
  const upload = multipart(boundary);
  const uploadStarted = Date.now();
  const tooLarge = await apiRetry('/trees/import', {
    method: 'POST', token: ownerToken, raw: true, body: upload,
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
  });
  const uploadMs = Date.now() - uploadStarted;
  check('PERF-007', 'multipart payload above 10MB is rejected within 5s',
    [400, 413].includes(tooLarge.status) && uploadMs < 5000, {
      expected: 'HTTP 400/413 in < 5000ms',
      actual: `status=${tooLarge.status}, ${uploadMs}ms, bytes=${upload.byteLength}`,
    });
}

try {
  await main();
} catch (error) {
  check('PERF-CRASH', 'phase 15 completed without an unhandled exception', false, {
    expected: 'no exception',
    actual: error?.stack || String(error),
  });
} finally {
  await cleanup();
  await close();
  finish('phase-15-performance');
}
