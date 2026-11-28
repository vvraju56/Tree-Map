/**
 * Shared result plumbing for the Phase 16 live-browser suite.
 *
 * Every browser check is recorded through scripts/qa/lib.mjs so the report
 * generator sees the same schema as the API/database phases. The helper also
 * finalises the JSONL stream and writes the phase summary from Playwright's
 * reporter/global teardown, which covers tests that fail before they emit.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { check } from '../../../scripts/qa/lib.mjs';

export const UI_IDS = Array.from({ length: 23 }, (_, index) => `UI-${String(index + 1).padStart(3, '0')}`);

export const UI_LABELS = {
  'UI-001': 'Landing page renders headline/CTA without fake demo credentials',
  'UI-002': 'Registration validates input and creates a real account',
  'UI-003': 'Wrong password is rejected and correct login succeeds',
  'UI-004': 'Dashboard renders the real tree list or empty state',
  'UI-005': 'Trees page create/rename/delete work against the live API',
  'UI-006': 'Tree editor renders canvas, toolbar and nodes without page errors',
  'UI-007': 'New person remains visible after a real browser refresh',
  'UI-008': 'AddRelationshipModal exposes the grouped relation catalog and search filtering',
  'UI-009': 'Explicit elder/younger birth order is recorded through the UI and API',
  'UI-010': 'Route legend shows red paternal and blue maternal colours',
  'UI-011': 'Analysis result explains the route in English, Tamil and Tanglish',
  'UI-012': 'Connection search reports the cross-tree not-linked error',
  'UI-013': 'Settings language and theme changes persist',
  'UI-014': 'Share/collaboration dialog displays a real invite URL',
  'UI-015': 'Import dialog rejects a bad file and imports a valid live export',
  'UI-016': 'Export menu triggers real download events without page errors',
  'UI-017': 'Admin area is hidden for users and visible for an isolated admin',
  'UI-018': 'Mobile navigation works without horizontal overflow',
  'UI-019': 'Primary controls have accessible names',
  'UI-020': 'Empty/loading/error states render safely',
  'UI-021': 'Representative buttons navigate, open, or call the API',
  'UI-022': 'Two browser sessions show live presence',
  'UI-023': 'Password-change form calls the real API and reports success honestly',
};

export const RESULT_DIR = process.env.QA_RESULT_DIR || join(process.cwd(), 'logs', 'qa-results');
export const RESULT_FILE = process.env.QA_RESULT_FILE || 'qa-results.jsonl';

/**
 * Focused smoke runs (for example --grep UI-001) must not synthesise FAILs for
 * checks that were deliberately not selected. Full suite runs still do, so a
 * crash can never be reported as a pass or silently omitted.
 */
export function isFocusedRun() {
  return process.env.QA_UI_FOCUS === '1'
    || process.argv.some((arg) => ['--grep', '-g', '--grep-invert'].includes(arg))
    || process.argv.some((arg) => arg.startsWith('--grep='));
}

/** `--list` only enumerates tests; finalising it would fabricate 23 FAILs. */
export function isListRun() {
  return process.argv.includes('--list');
}

mkdirSync(RESULT_DIR, { recursive: true });

export const resultPath = () => join(RESULT_DIR, RESULT_FILE);

export function readResults() {
  const path = resultPath();
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .flatMap((line) => {
      try { return [JSON.parse(line)]; } catch { return []; }
    });
}

/**
 * A UI ID is only allowed one honest status. If two spec files ever emit the
 * same ID, the strictest result wins: FAIL > NOT IMPLEMENTED > SKIP > PASS.
 * Equal-ranked duplicates keep the first emitted entry. This prevents a PASS
 * from one spec hiding a FAIL from another.
 */
const STATUS_RANK = {
  FAIL: 4,
  'NOT IMPLEMENTED': 3,
  SKIP: 2,
  PASS: 1,
};
const rank = (status) => STATUS_RANK[String(status || '')] || 0;

function strictest(entries) {
  return entries.reduce((chosen, entry) => (
    !chosen || rank(entry.status) > rank(chosen.status) ? entry : chosen
  ), null);
}

function groupUiResults(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const id = String(entry.id || '');
    if (!id.startsWith('UI-')) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(entry);
  }
  return groups;
}

/** Rewrite the JSONL so each UI ID appears exactly once with its strictest status. */
function canonicalizeUiResults() {
  const entries = readResults();
  const groups = groupUiResults(entries);
  const chosen = new Map();
  const duplicates = [];

  for (const [id, group] of groups) {
    const winner = strictest(group);
    const statuses = [...new Set(group.map((entry) => entry.status))];
    chosen.set(id, winner);
    if (group.length > 1 || statuses.length > 1) {
      duplicates.push({ id, statuses, count: group.length, kept: winner.status });
      winner.detail = `${winner.detail || ''} Deduplicated strictest-wins (${statuses.join(',')}); kept ${winner.status}.`.trim();
    }
  }

  if (duplicates.length) {
    const emitted = new Set();
    const canonical = [];
    for (const entry of entries) {
      const id = String(entry.id || '');
      if (!id.startsWith('UI-')) {
        canonical.push(entry);
        continue;
      }
      if (emitted.has(id)) continue;
      emitted.add(id);
      canonical.push(chosen.get(id));
    }
    writeFileSync(resultPath(), `${canonical.map((entry) => JSON.stringify(entry)).join('\n')}\n`, 'utf8');
    console.log(`UI duplicate IDs deduplicated strictest-wins: ${duplicates.map((item) => `${item.id}[${item.statuses.join('|')}]→${item.kept}`).join(', ')}`);
  }
  return duplicates;
}

export function writeSummary(name = 'phase-16-ui') {
  const groups = groupUiResults(readResults());
  const results = [...groups.values()].map(strictest).filter(Boolean);
  const counts = results.reduce((acc, entry) => {
    acc[entry.status] = (acc[entry.status] || 0) + 1;
    return acc;
  }, {});
  const executed = results.filter((entry) => entry.status === 'PASS' || entry.status === 'FAIL').length;
  writeFileSync(join(RESULT_DIR, `${name}.summary.json`), JSON.stringify({
    name,
    dedupePolicy: 'strictest-wins: FAIL > NOT IMPLEMENTED > SKIP > PASS; ties keep the first emitted result',
    counts,
    executed,
    results,
  }, null, 2), 'utf8');
  return { counts, executed, results };
}

/**
 * Synthesise an honest FAIL for any catalog ID that never emitted a result.
 * This prevents a crash or skip from being silently counted as a pass.
 */
export function finalizeUiResults() {
  if (isListRun()) return null;
  canonicalizeUiResults();
  const seen = new Set(readResults().map((entry) => entry.id));
  if (!isFocusedRun()) {
    for (const id of UI_IDS) {
      if (seen.has(id)) continue;
      check(id, UI_LABELS[id], false, {
        expected: 'real browser assertion emitted a result',
        actual: 'no structured result was recorded for this UI check',
        detail: 'The test did not reach its result emitter; treated as FAIL rather than PASS/SKIP.',
        evidence: `QA_RESULT_FILE=${RESULT_FILE}`,
        files: ['frontend/tests/phase-16-ui.spec.js'],
        fix: 'Fix the browser failure so the exact UI ID runs and emits a real result.',
        retest: `node frontend/node_modules/@playwright/test/cli.js test --grep ${id}`,
      });
    }
  }
  const summary = writeSummary();
  const summaryLine = `UI summary: ${summary.executed} executed, ${summary.counts.PASS || 0} passed, ${summary.counts.FAIL || 0} failed, ${summary.counts.SKIP || 0} skipped`;
  console.log(summaryLine);
  if (summary.counts.FAIL) process.exitCode = 1;
  return summary;
}
