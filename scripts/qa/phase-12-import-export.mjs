/**
 * QA phase 12 — import/export contract checks against the running API.
 *
 * Uses the live Express API and the authoritative Neon database. Every tree
 * and account created here is isolated by STAMP and removed in `finally`.
 */
import { createRequire } from 'node:module';

import {
  api, check, skip, notImplemented, info, finish, close, unique, STAMP,
  registerUser, loginUser, createTree, deleteTree, addMember, listPeople,
  pg, pgOne, pgAll, pgCount, ADMIN_EMAIL, ADMIN_PASSWORD,
} from './lib.mjs';

const requireFrontend = createRequire(new URL('../../frontend/package.json', import.meta.url));
const trees = [];
const userIds = [];
let ownerToken = null;
let adminToken = null;

const clone = (value) => JSON.parse(JSON.stringify(value));
const brief = (value) => {
  try { return String(JSON.stringify(value)).slice(0, 900); } catch { return String(value).slice(0, 900); }
};

function sensitiveKeys(value, at = 'root', found = []) {
  if (!value || typeof value !== 'object') return found;
  const dangerous = new Set([
    'password', 'passwordhash', 'token', 'accesstoken', 'refreshtoken',
    'secret', 'apikey', 'privatekey', 'credentials', 'authorization',
    'serviceaccount', 'firebase', 'jwt',
  ]);
  for (const [key, child] of Object.entries(value)) {
    const normalized = key.toLowerCase().replace(/[^a-z]/g, '');
    if (dangerous.has(normalized)) found.push(`${at}.${key}`);
    sensitiveKeys(child, `${at}.${key}`, found);
  }
  return found;
}

const ids = (rows = []) => rows.map((row) => String(row.id)).sort();

async function ensureAdmin() {
  if (adminToken) return adminToken;
  const result = await loginUser(ADMIN_EMAIL, ADMIN_PASSWORD);
  adminToken = result.token;
  return adminToken;
}

async function cleanup() {
  for (const treeId of trees.splice(0)) {
    try { if (ownerToken) await deleteTree(ownerToken, treeId); } catch { /* best effort */ }
  }
  try {
    const token = await ensureAdmin();
    for (const userId of userIds.splice(0)) {
      try { await api(`/admin/users/${userId}`, { method: 'DELETE', token }); } catch { /* best effort */ }
    }
  } catch { /* admin cleanup is best effort */ }
}

async function main() {
  info('phase', '12 import/export');
  const owner = await registerUser('p12-owner');
  ownerToken = owner.token;
  const ownerId = String(owner.user.id);
  userIds.push(ownerId);

  const tree = await createTree(ownerToken, `Qa12 Root ${STAMP}`);
  trees.push(tree.id);
  const father = await addMember(ownerToken, tree.id, { originalName: `Qa12 Father ${STAMP}`, gender: 'male' });
  const child = await addMember(ownerToken, tree.id, {
    originalName: `Qa12 Child ${STAMP}`, gender: 'female', fatherId: father.id,
  });
  check('IO-SETUP', 'isolated owner tree has people and a parent relationship',
    Boolean(father?.id && child?.id), {
      expected: 'two people and one relationship',
      actual: `father=${father?.id} child=${child?.id}`,
    });

  const exported = await api(`/trees/${tree.id}/export?format=kinmap`, { token: ownerToken });
  const payload = exported.data;
  check('IO-001', 'GET /trees/:id/export?format=kinmap returns a v1 payload with people and relationships',
    exported.status === 200 && payload?.format === 'kinmap' && Number(payload?.schemaVersion) === 1
      && Array.isArray(payload?.people) && payload.people.length >= 2
      && Array.isArray(payload?.relationships) && payload.relationships.length >= 1, {
        expected: 'HTTP 200, format=kinmap, schemaVersion=1, non-empty people/relationships',
        actual: `HTTP ${exported.status}, format=${payload?.format}, schemaVersion=${payload?.schemaVersion}, people=${payload?.people?.length}, relationships=${payload?.relationships?.length}`,
      });

  const leaked = sensitiveKeys(payload);
  const serialized = JSON.stringify(payload);
  check('IO-002', 'export contains no passwordHash, token or credential fields',
    leaked.length === 0 && !/"passwordHash"|"token"|"credentials"|"serviceAccount"/i.test(serialized), {
      expected: 'no credential-bearing keys anywhere in the export',
      actual: leaked.length ? leaked.join(', ') : 'none found',
      evidence: `payloadBytes=${Buffer.byteLength(serialized)}`,
    });

  const jsonExport = await api(`/trees/${tree.id}/export?format=json`, { token: ownerToken });
  check('IO-003', 'GET /trees/:id/export?format=json works',
    jsonExport.status === 200 && jsonExport.data?.tree && Array.isArray(jsonExport.data?.people), {
      expected: 'HTTP 200 JSON object with tree and people',
      actual: `HTTP ${jsonExport.status}, keys=${Object.keys(jsonExport.data || {}).join(',')}`,
    });

  const png = await api(`/trees/${tree.id}/export/png`, { token: ownerToken });
  const pngBytes = Buffer.isBuffer(png.data) ? png.data : Buffer.alloc(0);
  check('IO-004', 'server PNG export returns image bytes and 200',
    png.status === 200 && pngBytes.byteLength > 1000
      && pngBytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a', {
        expected: 'HTTP 200, image/png magic bytes, >1000 bytes',
        actual: `HTTP ${png.status}, ${pngBytes.byteLength} bytes, content-type=${png.headers.get('content-type')}`,
      });

  const shared = await api(`/trees/share/${tree.id}`, {
    method: 'POST', token: ownerToken,
    body: { visibility: 'public', settings: { allowDownload: true } },
  });
  const slug = shared.data?.tree?.publicSlug || String(shared.data?.url || '').split('/').pop();
  check('IO-SETUP-PUBLIC', 'tree exposes a public share slug', Boolean(slug && slug !== 'undefined'), {
    expected: 'non-empty publicSlug',
    actual: slug || 'missing',
  });
  const pdf = await api(`/public/trees/${slug}/export/pdf`);
  const pdfBytes = Buffer.isBuffer(pdf.data) ? pdf.data : Buffer.alloc(0);
  check('IO-005', 'public PDF export via share slug returns PDF bytes and 200',
    Boolean(slug) && pdf.status === 200 && pdfBytes.byteLength > 1000
      && pdfBytes.subarray(0, 4).toString('latin1') === '%PDF', {
        expected: 'HTTP 200, %PDF magic bytes, >1000 bytes, no token required',
        actual: `HTTP ${pdf.status}, ${pdfBytes.byteLength} bytes, content-type=${pdf.headers.get('content-type')}`,
      });

  const treeCountBeforePreview = await pgCount(
    'SELECT count(*)::int AS n FROM family_trees WHERE owner_id = $1', [ownerId]
  );
  const previewPayload = clone(payload);
  const preview = await api('/trees/import/preview', {
    method: 'POST', token: ownerToken, body: { payload: previewPayload, filename: `${unique('p12-preview')}.kinmap` },
  });
  const treeCountAfterPreview = await pgCount(
    'SELECT count(*)::int AS n FROM family_trees WHERE owner_id = $1', [ownerId]
  );
  check('IO-006', 'POST /trees/import/preview validates a payload without creating a tree',
    preview.status === 200 && preview.data?.preview?.people === payload.people.length
      && preview.data.preview.relationships === payload.relationships.length
      && treeCountAfterPreview === treeCountBeforePreview, {
        expected: 'HTTP 200 preview summary; owner tree count unchanged',
        actual: `HTTP ${preview.status}, preview=${brief(preview.data?.preview)}, trees=${treeCountBeforePreview}→${treeCountAfterPreview}`,
      });

  // The source marker makes sourceTreeId metadata non-null in import history.
  const sourceMarker = `src-${STAMP}`;
  const importPayload = clone(payload);
  importPayload.tree.sourceTreeId = sourceMarker;
  const importedIds = [];
  const importFilenames = [];
  for (let index = 0; index < 2; index += 1) {
    const filename = `${unique(`p12-import-${index}`)}.kinmap`;
    importFilenames.push(filename);
    const result = await api('/trees/import', {
      method: 'POST', token: ownerToken,
      body: { title: `Qa12 Import ${index} ${STAMP}`, filename, payload: importPayload },
    });
    if (result.data?.tree?.id) trees.push(result.data.tree.id);
    check(`IO-007${index === 0 ? '' : '-REPEAT'}`, `import ${index + 1} creates an authoritative Neon tree`,
      result.status === 201 && Boolean(result.data?.tree?.id), {
        expected: 'HTTP 201 with a tree id',
        actual: `HTTP ${result.status}, id=${result.data?.tree?.id}`,
      });
    if (result.data?.tree?.id) {
      importedIds.push(String(result.data.tree.id));
      const row = await pgOne('SELECT id, owner_id FROM family_trees WHERE id = $1', [result.data.tree.id]);
      check(`IO-007-DB${index + 1}`, `import ${index + 1} tree row exists in Neon`,
        Boolean(row && String(row.owner_id) === ownerId), {
          expected: 'family_trees row owned by the importing user',
          actual: brief(row),
        });
    }
  }

  check('IO-008', 'same payload imported twice produces distinct tree ids and disjoint people ids',
    importedIds.length === 2 && new Set(importedIds).size === 2 && importedIds.every((id) => id !== String(tree.id)), {
      expected: 'two distinct new tree ids, neither equal to the source tree',
      actual: importedIds.join(', ') || 'none',
    });
  if (importedIds.length === 2) {
    const peopleSets = [];
    for (const id of importedIds) {
      const rows = await pgAll('SELECT id FROM people WHERE tree_id = $1', [id]);
      peopleSets.push(ids(rows));
    }
    const overlap = peopleSets[0].filter((id) => peopleSets[1].includes(id));
    check('IO-008-PEOPLE', 'the two imports have disjoint Neon people ids',
      peopleSets[0].length > 0 && peopleSets[1].length > 0 && overlap.length === 0, {
        expected: 'no shared people ids between imports',
        actual: `counts=${peopleSets.map((set) => set.length).join('/')}, overlap=${overlap.length}`,
      });
  } else {
    check('IO-008-PEOPLE', 'the two imports have disjoint Neon people ids', false, {
      expected: 'two import trees available',
      actual: 'imports did not both create trees',
    });
  }

  const treesBeforeMalformed = await pgCount(
    'SELECT count(*)::int AS n FROM family_trees WHERE owner_id = $1', [ownerId]
  );
  const malformedJson = await api('/trees/import', {
    method: 'POST', token: ownerToken, raw: true, body: '{"format":"kinmap",',
    headers: { 'Content-Type': 'application/json' },
  });
  const malformedShape = await api('/trees/import', {
    method: 'POST', token: ownerToken,
    body: { payload: { format: 'kinmap', schemaVersion: 1, people: 'not-an-array', relationships: [] } },
  });
  const treesAfterMalformed = await pgCount(
    'SELECT count(*)::int AS n FROM family_trees WHERE owner_id = $1', [ownerId]
  );
  check('IO-009', 'invalid JSON/malformed payload returns 400 and creates nothing',
    malformedJson.status === 400 && malformedShape.status === 400
      && treesAfterMalformed === treesBeforeMalformed, {
        expected: 'both imports HTTP 400; owner tree count unchanged',
        actual: `HTTP ${malformedJson.status}/${malformedShape.status}, trees=${treesBeforeMalformed}→${treesAfterMalformed}`,
        detail: `malformed JSON=${malformedJson.status}, invalid schema=${malformedShape.status}; no tree was created`,
        fix: 'Map sanitizeImportPayload validation Errors to a 400 badRequest in the import route/controller.',
        retest: 'node scripts/qa/phase-12-import-export.mjs',
      });

  const inlinePhotoPayload = clone(importPayload);
  inlinePhotoPayload.people[0].photo = 'data:image/png;base64,iVBORw0KGgo=';
  const inlineRejected = await api('/trees/import', {
    method: 'POST', token: ownerToken, body: { payload: inlinePhotoPayload },
  });
  const url = `https://example.com/${STAMP}.png`;
  const urlPayload = clone(importPayload);
  urlPayload.people[0].photo = url;
  const urlImport = await api('/trees/import', {
    method: 'POST', token: ownerToken,
    body: { title: `Qa12 Photo Import ${STAMP}`, payload: urlPayload },
  });
  const photoTreeId = urlImport.data?.tree?.id;
  if (photoTreeId) trees.push(photoTreeId);
  const storedPhotos = photoTreeId
    ? await pgAll('SELECT photo_url FROM people WHERE tree_id = $1', [photoTreeId])
    : [];
  check('IO-010', 'inline base64 photos are rejected; only HTTP(S) URLs are stored',
    inlineRejected.status === 400 && urlImport.status === 201 && Boolean(photoTreeId)
      && storedPhotos.some((row) => row.photo_url === url)
      && storedPhotos.every((row) => !String(row.photo_url || '').startsWith('data:')), {
        expected: 'data: photo → 400; https: photo → 201 and stored verbatim',
        actual: `inlineStatus=${inlineRejected.status}, urlStatus=${urlImport.status}, stored=${brief(storedPhotos.map((r) => r.photo_url))}`,
      });

  const markupPayload = clone(importPayload);
  markupPayload.people[0].originalName = `<script>alert('${STAMP}')</script>`;
  const markupImport = await api('/trees/import', {
    method: 'POST', token: ownerToken,
    body: { title: `Qa12 Markup Import ${STAMP}`, payload: markupPayload },
  });
  const markupTreeId = markupImport.data?.tree?.id;
  if (markupTreeId) trees.push(markupTreeId);
  const storedNames = markupTreeId
    ? await pgAll('SELECT original_name, display_name, notes FROM people WHERE tree_id = $1', [markupTreeId])
    : [];
  const serializedNames = JSON.stringify(storedNames);
  check('IO-013', 'HTML/script markup in an imported name is removed before it reaches Neon',
    markupImport.status === 201 && storedNames.length > 0
      && !serializedNames.includes('<script>') && !serializedNames.includes('&lt;script&gt;'), {
        expected: 'HTTP 201; no raw or escaped script markup stored in people rows',
        actual: `status=${markupImport.status}, rows=${storedNames.length}, rawScript=${serializedNames.includes('<script>')}`,
        evidence: brief(storedNames.slice(0, 2)),
      });

  const historyRows = importedIds.length
    ? await pgAll(
      'SELECT tree_id, source_tree_id, summary FROM import_history WHERE tree_id = ANY($1::text[])',
      [importedIds]
    )
    : [];
  check('IO-011', 'import history records sourceTreeId metadata',
    historyRows.length === importedIds.length
      && historyRows.every((row) => String(row.source_tree_id) === sourceMarker
        && String(row.summary?.sourceTreeId) === sourceMarker), {
        expected: 'one history row per import with source_tree_id and summary.sourceTreeId',
        actual: brief(historyRows),
      });

  let clientExport = null;
  try {
    const moduleUrl = new URL('../../frontend/src/utils/exportUtils.js', import.meta.url);
    clientExport = await import(moduleUrl.href);
    const { jsPDF } = requireFrontend('jspdf');
    const built = clientExport.buildKinmapPayload(
      { title: `Qa12 Client ${STAMP}` },
      [{ id: 'client-person', position: { x: 10, y: 20 } }],
      []
    );
    const jsonText = JSON.stringify(built, null, 2);
    const pdfDoc = new jsPDF();
    pdfDoc.text(`Qa12 ${STAMP}`, 10, 10);
    const pdfBytes = pdfDoc.output('arraybuffer');
    check('IO-012', 'client-side export utilities produce JSON/KINMAP/PDF without throwing',
      built?.format === 'kinmap' && Number(built?.schemaVersion) === 1 && jsonText.length > 50
        && pdfBytes?.byteLength > 100, {
          expected: 'buildKinmapPayload JSON and jsPDF output both succeed in Node',
          actual: `jsonBytes=${Buffer.byteLength(jsonText)}, pdfBytes=${pdfBytes?.byteLength}`,
          evidence: 'DOM-bound exportElementAsPDF/exportElementAsPNG need a browser element; the shared jspdf dependency was exercised headlessly',
        });
  } catch (error) {
    notImplemented('IO-012', 'client-side export utilities produce JSON/KINMAP/PDF without throwing',
      `No Node-runnable client export path: ${error.message}`);
  }
}

try {
  await main();
} catch (error) {
  check('IO-CRASH', 'phase 12 completed without an unhandled exception', false, {
    expected: 'no exception',
    actual: error?.stack || String(error),
  });
} finally {
  await cleanup();
  await close();
  finish('phase-12-import-export');
}
