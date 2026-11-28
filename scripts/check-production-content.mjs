/**
 * Static production-content guard.
 *
 * Fails when demo credentials, seeded demo identities/tree names or generated
 * verification accounts leak into shipped frontend UI source. Illustrative
 * preview copy is explicitly allow-listed so placeholders remain usable.
 * Also checks (without executing or editing it) that backend/seed.js keeps its
 * production demo-data guard.
 *
 * Usage: node scripts/check-production-content.mjs
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const frontendSrc = path.join(root, 'frontend', 'src');

// Explicit allow-list: illustrative placeholders, not usable credentials or
// shipped demo data. A match is only ignored when the line contains one of these.
const ALLOWED_PREVIEW_TERMS = [
  'you@example.com',
  'family@example.com',
  'name@example.com',
  'hello@kinmap.app',
  'e.g. The Raju Family',
  'landing.exploreDemo',
  'See how it works',
  'இது எப்படி வேலை செய்கிறது',
  'Eppa vellai panuthu nu paaru',
];

const FORBIDDEN = [
  { label: 'demo/admin credential', pattern: /(demo|admin)@kinmap\.app|demo123456|admin123456/i },
  { label: 'seeded demo identity or tree name', pattern: /\bDemo User\b|\bRaju Family Tree\b|raju-family-tree|\bSmoke Tester\b|\bSmoke Family\b/i },
  { label: 'generated verification account prefix', pattern: /\b(verify|smoke|collab|managed|rt-(owner|guest|outsider))-[a-z0-9]{4,}/i },
  { label: 'unallow-listed demo UI copy', pattern: /demo/i, allowListOnly: true },
];

let failures = 0;
const check = (condition, label, extra = '') => {
  if (!condition) failures += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'} ${label}${extra ? ` (${extra})` : ''}`);
};

const isAllowed = (line) => ALLOWED_PREVIEW_TERMS.some((term) =>
  line.toLowerCase().includes(term.toLowerCase()));

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

async function main() {
  console.log(`Production content guard → ${path.relative(root, frontendSrc)}\n`);
  console.log(`Allow-listed illustration terms: ${ALLOWED_PREVIEW_TERMS.join(' | ')}\n`);

  let files = [];
  try {
    files = await walk(frontendSrc);
  } catch (error) {
    check(false, 'frontend/src is readable', error.message);
    return;
  }
  check(files.length > 0, 'frontend/src contains source files', `${files.length} files`);

  const violations = [];
  let allowedLineCount = 0;
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    const lines = text.split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      const allowed = isAllowed(line);
      if (allowed) allowedLineCount += 1;
      for (const rule of FORBIDDEN) {
        if (!rule.pattern.test(line)) continue;
        // Only the generic "demo copy" rule is suppressed by the allow-list.
        // Credentials and seeded identities are never suppressible.
        if (rule.allowListOnly && allowed) continue;
        violations.push(`${path.relative(root, file)}:${index + 1} [${rule.label}] ${line.trim().slice(0, 160)}`);
      }
    }
  }
  check(
    violations.length === 0,
    'no demo credentials/tree names or verification accounts in frontend/src',
    violations.length ? `${violations.length} violation(s)` : `${allowedLineCount} allow-listed illustrative line(s)`
  );
  for (const violation of violations.slice(0, 20)) console.log(`  ${violation}`);

  // Static seed guard: no execution, no backend edits.
  const seedPath = path.join(root, 'backend', 'seed.js');
  let seedSource = '';
  try {
    seedSource = await readFile(seedPath, 'utf8');
  } catch (error) {
    check(false, 'backend/seed.js is readable', error.message);
    return;
  }
  check(
    /if \(process\.env\.NODE_ENV !== 'production'[\s\S]{0,200}SEED_DEMO_DATA/.test(seedSource),
    'seed gates demo users/tree behind NODE_ENV !== production'
  );
  check(
    seedSource.includes("process.env.NODE_ENV === 'production'")
      && seedSource.includes('MAIN_ADMIN_EMAIL')
      && seedSource.includes('MAIN_ADMIN_PASSWORD'),
    'seed requires admin credentials in production'
  );
  check(
    seedSource.includes('Production seed complete (no demo data created)'),
    'production seed branch reports that no demo data was created'
  );
}

main()
  .catch((error) => {
    failures += 1;
    console.error(`CONTENT_CHECK_FAILED ${error.stack || error.message}`);
  })
  .finally(() => {
    console.log(`\n${failures === 0 ? '✅ Production content checks passed.' : `❌ ${failures} production content check(s) failed.`}`);
    process.exitCode = failures ? 1 : 0;
  });
