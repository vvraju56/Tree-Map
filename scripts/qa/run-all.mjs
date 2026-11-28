/**
 * Sequentially execute the live KinMap Phase 1–20 QA suites.
 *
 * The API must already be running. The frontend dev server is started by the
 * Playwright config when the UI phase is included.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';

const root = resolve(new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const runStamp = `${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`;
const resultDir = join(root, 'logs', 'qa-results', `run-${runStamp}`);
const logDir = join(root, 'logs', 'qa');
mkdirSync(resultDir, { recursive: true });
mkdirSync(logDir, { recursive: true });
writeFileSync(join(root, 'logs', 'qa-results', 'latest.json'), JSON.stringify({ runStamp, resultDir }, null, 2), 'utf8');

const phaseList = process.env.QA_PHASES || '';
const only = phaseList.trim() ? phaseList.split(',').map((s) => s.trim()).filter(Boolean) : null;
const skipUi = process.env.QA_SKIP_UI === '1';

const phases = [
  ['02', 'auth', 'scripts/qa/phase-02-auth.mjs'],
  ['03', 'trees', 'scripts/qa/phase-03-trees.mjs'],
  ['04', 'people', 'scripts/qa/phase-04-people.mjs'],
  ['05', 'relationships', 'scripts/qa/phase-05-relationships.mjs'],
  ['06', 'engine', 'scripts/qa/phase-06-engine.mjs'],
  ['07', 'languages', 'scripts/qa/phase-07-languages.mjs'],
  ['09', 'db-realtime', 'scripts/qa/phase-09-db-realtime.mjs'],
  ['10', 'admin', 'scripts/qa/phase-10-admin.mjs'],
  ['11', 'sharing', 'scripts/qa/phase-11-sharing.mjs'],
  ['12', 'import-export', 'scripts/qa/phase-12-import-export.mjs'],
  ['13', 'storage-fcm', 'scripts/qa/phase-13-storage-fcm.mjs'],
  ['14', 'security', 'scripts/qa/phase-14-security.mjs'],
  ['15', 'performance', 'scripts/qa/phase-15-performance.mjs'],
  ['17', 'final-journey', 'scripts/qa/phase-17-final-journey.mjs'],
];

const env = {
  ...process.env,
  API_BASE: process.env.API_BASE || 'http://localhost:5000/api',
  DATABASE_URL: process.env.DATABASE_URL || 'postgresql://kinmap:kinmap@127.0.0.1:5432/kinmap',
  PGSSLMODE: process.env.PGSSLMODE || 'disable',
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/kinmap',
  JWT_SECRET: process.env.JWT_SECRET || 'local-development-secret-change-me',
  MAIN_ADMIN_EMAIL: process.env.MAIN_ADMIN_EMAIL || 'admin@kinmap.app',
  MAIN_ADMIN_PASSWORD: process.env.MAIN_ADMIN_PASSWORD || 'admin123456',
  FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:5173',
  QA_RESULT_DIR: resultDir,
};

function runPhase(id, name, command, args, cwd = root) {
  if (only && !only.includes(id)) return null;
  const resultFile = `phase-${id}-${name}.jsonl`;
  const phaseEnv = { ...env, QA_RESULT_FILE: resultFile };
  const logPath = join(logDir, `phase-${id}-${name}.log`);
  process.stdout.write(`\n=== PHASE ${id} ${name} ===\n`);
  const started = Date.now();
  const proc = spawnSync(command, args, {
    cwd,
    env: phaseEnv,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${proc.stdout || ''}${proc.stderr || ''}`;
  writeFileSync(logPath, output, 'utf8');
  process.stdout.write(output);
  const durationMs = Date.now() - started;
  const entry = {
    id,
    name,
    status: proc.status === 0 ? 'PASS' : 'FAIL',
    exitCode: proc.status,
    durationMs,
    logPath,
    resultFile: join(resultDir, resultFile),
  };
  process.stdout.write(`--- phase ${id} ${entry.status} in ${durationMs}ms ---\n`);
  return entry;
}

const summary = [];
for (const [id, name, script] of phases) {
  const entry = runPhase(id, name, process.execPath, [script]);
  if (entry) summary.push(entry);
}

if (!skipUi && (!only || only.includes('16'))) {
  // Invoke Playwright directly. `npm exec playwright test --reporter=list`
  // consumes the flags as npm config instead of forwarding them to Playwright.
  const cli = join(root, 'frontend', 'node_modules', '@playwright', 'test', 'cli.js');
  const entry = runPhase('16', 'ui', process.execPath, [cli, 'test', 'tests/phase-16-ui.spec.js'], join(root, 'frontend'));
  if (entry) summary.push(entry);
}

writeFileSync(join(resultDir, 'run-summary.json'), JSON.stringify({
  runStamp,
  startedAt: new Date().toISOString(),
  phases: summary,
}, null, 2), 'utf8');

const failed = summary.filter((entry) => entry.status !== 'PASS');
console.log(`\nQA run ${runStamp}: ${summary.length} phases, ${summary.length - failed.length} passed, ${failed.length} failed`);
if (failed.length) {
  console.log(`Failed phases: ${failed.map((entry) => entry.id).join(', ')}`);
  process.exitCode = 1;
}
