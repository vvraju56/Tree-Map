/**
 * Syntax-check every backend .js file (excluding dependencies and generated
 * data) with the same Node runtime that runs the API.
 *
 * Usage: node scripts/check-backend-syntax.mjs
 */
import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backend = path.join(root, 'backend');
const EXCLUDED_DIRS = new Set(['node_modules', '.data', 'dist', 'coverage']);

async function jsFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory() && !EXCLUDED_DIRS.has(entry.name)) {
      files.push(...await jsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(full);
    }
  }
  return files;
}

const files = (await jsFiles(backend)).sort();
if (!files.length) {
  console.error('No backend .js files found');
  process.exit(1);
}

for (const file of files) {
  const relative = path.relative(root, file).replace(/\\/g, '/');
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    console.error(`FAIL ${relative}`);
    process.stderr.write(result.stderr || '');
    process.exit(1);
  }
}

console.log(`PASS node --check on ${files.length} backend .js file(s)`);
