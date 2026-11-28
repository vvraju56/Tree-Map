/**
 * QA phase 09 — authoritative Neon writes, derived stores and Socket.io.
 *
 * Runs against the live API, Neon, MongoDB, Turso and Socket.io. Every fixture
 * is unique to this run and is removed in `finally`.
 */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  api, check, info, finish, close, wait, unique, STAMP,
  registerUser, createTree, deleteTree, addMember, addFamily, listPeople,
  pg, pgOne, pgAll, pgCount, BASE,
} from './lib.mjs';

const requireBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
const requireFrontend = createRequire(new URL('../../frontend/package.json', import.meta.url));
const { MongoClient } = requireBackend('mongodb');
const { createClient } = requireBackend('@libsql/client');
const { processBatch } = requireBackend('./services/syncWorker');
const { connectDB, disconnectDB } = requireBackend('./config/db');
const { io } = requireFrontend('socket.io-client');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/kinmap';
const MONGODB_DB = process.env.MONGODB_DB || 'kinmap';
const TURSO_URL = process.env.TURSO_DATABASE_URL
  || `file:${path.resolve(process.cwd(), 'backend', '.data', 'turso-archive.db').replace(/\\/g, '/')}`;
const TURSO_TOKEN = process.env.TURSO_AUTH_TOKEN || undefined;

const state = {
  owner: null,
  trees: [], // { id, token }
  userIds: [],
  sockets: [],
  mongo: null,
  turso: null,
};

const hashOf = (value) => createHash('sha256').update(String(value)).digest('hex');
const short = (value, length = 160) => String(value ?? '').slice(0, length);

/**
 * Drain the real projection worker deterministically. A long QA session can
 * leave a global outbox backlog, so waiting on a wall-clock interval alone is
 * not a reliable assertion. `processBatch` is the same worker code the API
 * runs; calling it here only accelerates committed outbox events, never an
 * authoritative write.
 */
async function drainOutbox(treeIds, timeout = 60000) {
  const deadline = Date.now() + timeout;
  let batches = 0;
  while (Date.now() < deadline) {
    const row = await pgOne(
      `SELECT count(*)::int AS n FROM sync_outbox
        WHERE status <> 'done'
          AND (payload->>'treeId' = ANY($1) OR aggregate_id LIKE ANY($2))`,
      [treeIds, treeIds.map((id) => `%${id}%`)]
    );
    if (row?.n === 0) return { settled: true, batches };
    try {
      await processBatch();
      batches += 1;
    } catch (error) {
      // The API worker may hold the lease or a secondary store may be busy;
      // keep polling until the deadline instead of hiding the outcome.
    }
    await wait(50);
  }
  return { settled: false, batches };
}

function connectSocket(token) {
  return new Promise((resolve, reject) => {
    const socket = io(new URL(BASE).origin, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: false,
      timeout: 6000,
    });
    const timer = setTimeout(() => reject(new Error('socket connect timeout')), 7000);
    socket.once('connect', () => {
      clearTimeout(timer);
      state.sockets.push(socket);
      resolve(socket);
    });
    socket.once('connect_error', (error) => {
      clearTimeout(timer);
      socket.disconnect();
      reject(error);
    });
  });
}

function emitAck(socket, event, payload, timeout = 6000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, message: `${event} ack timeout` }), timeout);
    socket.emit(event, payload, (result) => {
      clearTimeout(timer);
      resolve(result || {});
    });
  });
}

function nextEvent(socket, event, timeout = 7000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolve(null);
    }, timeout);
    const handler = (payload) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, handler);
  });
}

async function cleanup() {
  for (const socket of state.sockets) {
    try { socket.disconnect(); } catch { /* already gone */ }
  }
  for (const { id, token } of state.trees) {
    try { await deleteTree(token, id); } catch { /* tree may already be gone */ }
  }
  try { await state.mongo?.close(); } catch { /* ignore secondary cleanup */ }
  try { state.turso?.close(); } catch { /* ignore secondary cleanup */ }
  try { await disconnectDB(); } catch { /* ignore secondary cleanup */ }
}

async function main() {
  console.log(`QA phase 09 → ${BASE}\n`);
  // The in-process drain uses the backend's real MongoStore/Turso modules;
  // connect Mongoose first so projection writes never sit in the buffer.
  await connectDB(MONGODB_URI);

  const health = await api('/health');
  const databases = health.data?.databases || {};
  const knownStates = new Set(['connected', 'disconnected', 'disabled', 'configured']);
  check('DB-001', 'health reports every backing service state honestly',
    health.status === 200
      && health.data?.status === (databases.neon === 'connected' ? 'ok' : 'degraded')
      && databases.neon === 'connected'
      && ['mongo', 'turso', 'realtime', 'firebase'].every((key) => knownStates.has(databases[key])),
    {
      expected: 'HTTP 200, neon=connected, status=ok, and string states for mongo/turso/realtime/firebase',
      actual: JSON.stringify({ http: health.status, status: health.data?.status, databases }),
    });

  const tables = await pgAll(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'"
  );
  const present = new Set(tables.map((row) => row.table_name));
  // These are the authoritative names used by NeonRepository. Legacy labels
  // (trees / token_revocations / audit_logs) are not schema objects.
  const required = [
    'users', 'family_trees', 'people', 'relationships', 'tree_permissions', 'tree_invitations',
    'language_terms', 'revoked_tokens', 'sync_status', 'notification_deliveries', 'activity_logs',
  ];
  const missing = required.filter((name) => !present.has(name));
  check('DB-002', 'Neon schema contains every authoritative table name', missing.length === 0, {
    expected: `authoritative tables: ${required.join(', ')}`,
    actual: missing.length ? `missing: ${missing.join(', ')}` : `all authoritative tables present: ${required.join(', ')}`,
    evidence: JSON.stringify({
      schemaTables: tables.length,
      authoritativeTables: required,
      presentTables: [...present].sort(),
    }),
    files: ['backend/repositories/NeonRepository.js', 'DATABASE_SCHEMA.md'],
    fix: 'DB-002 must check the real Neon schema names, not legacy aliases.',
    retest: 'node scripts/qa/phase-09-db-realtime.mjs',
  });

  const owner = await registerUser('qa09-owner');
  state.owner = owner;
  state.userIds.push(owner.user.id);
  const tree = await createTree(owner.token, `QA09 DB ${unique('tree')}`);
  state.trees.push({ id: tree.id, token: owner.token });

  const immediateName = unique('db003-immediate');
  const immediate = await api('/members', {
    method: 'POST', token: owner.token,
    body: { treeId: tree.id, originalName: immediateName },
  });
  const immediateRow = await pgOne('SELECT id, original_name FROM people WHERE id = $1', [immediate.data?.person?.id]);
  check('DB-003', 'REST write is already visible in Neon when the response returns',
    immediate.status === 201 && immediateRow?.original_name === immediateName,
    {
      expected: `people row original_name=${immediateName} immediately after HTTP 201`,
      actual: immediateRow ? `${immediateRow.original_name} (${immediateRow.id})` : 'no Neon row yet',
      evidence: `personId=${immediate.data?.person?.id || 'missing'}; no polling used`,
    });

  // Parent cycle: subject already parents the candidate, so the reversed edge
  // must be rejected with no committed rows.
  const cycleSubject = await addMember(owner.token, tree.id, { originalName: unique('cycle-subject') });
  const cycleChildAdded = await addFamily(owner.token, {
    treeId: tree.id, subjectId: cycleSubject.id, relation: 'son',
    person: { newPerson: { originalName: unique('cycle-child'), gender: 'male' } },
  });
  const cycleChild = cycleChildAdded.data?.person;
  const cyclePeopleBefore = await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [tree.id]);
  const cycleRelationsBefore = await pgCount('SELECT count(*)::int AS n FROM relationships WHERE tree_id = $1', [tree.id]);
  const cycleAttempt = await addFamily(owner.token, {
    treeId: tree.id, subjectId: cycleSubject.id, relation: 'father',
    person: { personId: cycleChild?.id },
  });
  const cyclePeopleAfter = await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [tree.id]);
  const cycleRelationsAfter = await pgCount('SELECT count(*)::int AS n FROM relationships WHERE tree_id = $1', [tree.id]);
  check('DB-004', 'parent-cycle rejection leaves no inserted people or relationships',
    cycleChildAdded.status === 201 && cycleAttempt.status === 409
      && cyclePeopleAfter === cyclePeopleBefore && cycleRelationsAfter === cycleRelationsBefore,
    {
      expected: 'HTTP 409 and unchanged Neon people/relationship counts',
      actual: JSON.stringify({
        http: cycleAttempt.status,
        message: cycleAttempt.data?.message,
        people: { before: cyclePeopleBefore, after: cyclePeopleAfter },
        relationships: { before: cycleRelationsBefore, after: cycleRelationsAfter },
      }),
      evidence: `treeId=${tree.id}`,
    });

  // A second spouse is rejected after the candidate person was resolved inside
  // the transaction, so its rollback is observable in Neon.
  const spouseSubject = await addMember(owner.token, tree.id, { originalName: unique('spouse-subject') });
  const firstSpouse = await addFamily(owner.token, {
    treeId: tree.id, subjectId: spouseSubject.id, relation: 'wife',
    person: { newPerson: { originalName: unique('first-spouse'), gender: 'female' } },
  });
  const spousePeopleBefore = await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [tree.id]);
  const spouseRelationsBefore = await pgCount('SELECT count(*)::int AS n FROM relationships WHERE tree_id = $1', [tree.id]);
  const secondSpouseName = unique('second-spouse-candidate');
  const secondSpouse = await addFamily(owner.token, {
    treeId: tree.id, subjectId: spouseSubject.id, relation: 'husband',
    person: { newPerson: { originalName: secondSpouseName, gender: 'male' } },
  });
  const spousePeopleAfter = await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [tree.id]);
  const spouseRelationsAfter = await pgCount('SELECT count(*)::int AS n FROM relationships WHERE tree_id = $1', [tree.id]);
  const orphanSpouse = await pgCount(
    'SELECT count(*)::int AS n FROM people WHERE tree_id = $1 AND original_name = $2',
    [tree.id, secondSpouseName]
  );
  check('DB-005', 'second-spouse rejection rolls back the candidate person',
    firstSpouse.status === 201 && secondSpouse.status === 409
      && spousePeopleAfter === spousePeopleBefore && spouseRelationsAfter === spouseRelationsBefore
      && orphanSpouse === 0,
    {
      expected: 'HTTP 409, no candidate person row, unchanged Neon counts',
      actual: JSON.stringify({
        http: secondSpouse.status,
        message: secondSpouse.data?.message,
        people: { before: spousePeopleBefore, after: spousePeopleAfter },
        relationships: { before: spouseRelationsBefore, after: spouseRelationsAfter },
        candidateRows: orphanSpouse,
      }),
    });

  // Legacy rows inserted outside the API stay authoritative/readable but are
  // excluded from relationship-search suggestions.
  const legacyName = unique('legacy-unknown');
  const legacyId = `legacy-${STAMP}`;
  await pg.query(
    `INSERT INTO people (id, tree_id, original_name, display_name, is_unknown, unknown_kind, position, created_by)
     VALUES ($1, $2, $3, $3, true, 'legacy', '{}'::jsonb, $4)`,
    [legacyId, tree.id, legacyName, owner.user.id]
  );
  const readableLegacy = (await listPeople(owner.token, tree.id)).some((person) => String(person.id) === legacyId);
  const search = await api(`/people/search?q=${encodeURIComponent(legacyName)}&treeId=${tree.id}`, { token: owner.token });
  const searchIds = (search.data?.results || []).map((person) => String(person.id));
  check('DB-009', 'direct legacy unknown row is readable but excluded from /people/search',
    readableLegacy && search.status === 200 && !searchIds.includes(legacyId),
    {
      expected: 'row present in /trees/:id/people and absent from /people/search results',
      actual: JSON.stringify({ readableLegacy, searchStatus: search.status, resultIds: searchIds }),
      evidence: `treeId=${tree.id}; legacyId=${legacyId}`,
    });

  // Transaction atomicity: the happy path inserts both the intermediate parent
  // and the relative; two failure paths insert nothing at all.
  const atomicTree = await createTree(owner.token, `QA09 Atomic ${unique('tree')}`);
  state.trees.push({ id: atomicTree.id, token: owner.token });
  const atomicSubject = await addMember(owner.token, atomicTree.id, { originalName: unique('atomic-subject') });
  const atomicChildAdded = await addFamily(owner.token, {
    treeId: atomicTree.id, subjectId: atomicSubject.id, relation: 'son',
    person: { newPerson: { originalName: unique('atomic-child'), gender: 'male' } },
  });
  const atomicChild = atomicChildAdded.data?.person;
  const beforeAtomic = await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [atomicTree.id]);
  const beforeAtomicRelations = await pgCount('SELECT count(*)::int AS n FROM relationships WHERE tree_id = $1', [atomicTree.id]);

  const atomicSuccess = await addFamily(owner.token, {
    treeId: atomicTree.id,
    subjectId: atomicSubject.id,
    relation: 'grandfather',
    relationSide: 'father',
    anchors: [{ role: 'parent', side: 'father', spec: { newPerson: { originalName: unique('atomic-intermediate'), gender: 'male' } } }],
    person: { newPerson: { originalName: unique('atomic-grandfather'), gender: 'male' } },
  });
  const afterSuccess = await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [atomicTree.id]);
  const afterSuccessRelations = await pgCount('SELECT count(*)::int AS n FROM relationships WHERE tree_id = $1', [atomicTree.id]);

  const missingAnchorName = unique('atomic-missing-anchor');
  const missingAnchor = await addFamily(owner.token, {
    treeId: atomicTree.id,
    subjectId: atomicSubject.id,
    relation: 'fathersElderBrother',
    anchors: [null],
    person: { newPerson: { originalName: missingAnchorName, gender: 'male' } },
  });
  const afterMissing = await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [atomicTree.id]);
  const afterMissingRelations = await pgCount('SELECT count(*)::int AS n FROM relationships WHERE tree_id = $1', [atomicTree.id]);

  const rollbackName = unique('atomic-rolled-back-parent');
  const midTransactionFailure = await addFamily(owner.token, {
    treeId: atomicTree.id,
    subjectId: atomicSubject.id,
    relation: 'grandfather',
    relationSide: 'father',
    anchors: [{ role: 'parent', side: 'father', spec: { newPerson: { originalName: rollbackName, gender: 'male' } } }],
    person: { personId: atomicChild?.id },
  });
  const afterRollback = await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [atomicTree.id]);
  const afterRollbackRelations = await pgCount('SELECT count(*)::int AS n FROM relationships WHERE tree_id = $1', [atomicTree.id]);
  const rolledBackRows = await pgCount(
    'SELECT count(*)::int AS n FROM people WHERE tree_id = $1 AND original_name = $2',
    [atomicTree.id, rollbackName]
  );
  const missingAnchorRows = await pgCount(
    'SELECT count(*)::int AS n FROM people WHERE tree_id = $1 AND original_name = $2',
    [atomicTree.id, missingAnchorName]
  );
  check('DB-010', 'add-family commits all rows or none when a required anchor fails',
    atomicSuccess.status === 201
      && (atomicSuccess.data?.createdPeople || []).length >= 2
      && afterSuccess === beforeAtomic + 2 && afterSuccessRelations > beforeAtomicRelations
      && missingAnchor.status === 409 && missingAnchorRows === 0
      && afterMissing === afterSuccess && afterMissingRelations === afterSuccessRelations
      && midTransactionFailure.status === 409 && rolledBackRows === 0
      && afterRollback === afterMissing && afterRollbackRelations === afterMissingRelations,
    {
      expected: 'success inserts intermediate+relative; missing anchor and mid-transaction cycle insert zero rows',
      actual: JSON.stringify({
        success: { http: atomicSuccess.status, created: (atomicSuccess.data?.createdPeople || []).length, people: [beforeAtomic, afterSuccess], relationships: [beforeAtomicRelations, afterSuccessRelations] },
        missingAnchor: { http: missingAnchor.status, message: missingAnchor.data?.message, people: [afterSuccess, afterMissing], relationships: [afterSuccessRelations, afterMissingRelations] },
        cycleRollback: { http: midTransactionFailure.status, message: midTransactionFailure.data?.message, people: [afterMissing, afterRollback], relationships: [afterMissingRelations, afterRollbackRelations], strayRows: rolledBackRows },
      }),
      evidence: `treeId=${atomicTree.id}`,
    });

  // Projection fixtures: an import creates Mongo staging plus tree snapshots,
  // and one analysis call creates the relationship cache entry.
  const importFilename = `${unique('qa09-projection')}.kinmap`;
  const importedTreeTitle = unique('qa09-projection-tree');
  const importResult = await api('/trees/import', {
    method: 'POST', token: owner.token,
    body: {
      title: importedTreeTitle,
      filename: importFilename,
      payload: {
        format: 'kinmap',
        schemaVersion: 1,
        tree: { title: importedTreeTitle, description: 'QA phase 09 projection fixture' },
        people: [
          { id: 'qa09-parent', originalName: unique('qa09-projection-parent'), gender: 'male', position: { x: 0, y: 0 } },
          { id: 'qa09-child', originalName: unique('qa09-projection-child'), gender: 'female', position: { x: 0, y: 180 } },
        ],
        relationships: [{
          personA: 'qa09-parent', personB: 'qa09-child', relationshipType: 'father',
          parentRole: 'father', lineage: 'paternal', kind: 'blood',
        }],
      },
    },
  });
  const importedTree = importResult.data?.tree;
  if (importedTree?.id) state.trees.push({ id: importedTree.id, token: owner.token });
  const projectionPeople = importedTree?.id ? await listPeople(owner.token, importedTree.id) : [];
  const projectionParent = projectionPeople.find((person) => String(person.originalName || '').startsWith('qa09-projection-parent'));
  const projectionChild = projectionPeople.find((person) => String(person.originalName || '').startsWith('qa09-projection-child'));
  const analysis = projectionParent && projectionChild
    ? await api(`/relationships/find?personA=${projectionParent.id}&personB=${projectionChild.id}`, { token: owner.token })
    : { status: 0, data: null };

  const isolatedTreeIds = [...new Set(state.trees.filter((entry) => entry.id).map((entry) => entry.id))];
  const drain = await drainOutbox(isolatedTreeIds);
  const outboxSettled = drain.settled;
  const failureRows = [];
  let projectionFailures = 0;
  for (const isolatedId of isolatedTreeIds) {
    const rows = await pgAll(
      `SELECT s.aggregate_id, s.last_error FROM sync_status s
         JOIN sync_outbox o ON o.id = s.event_id
        WHERE s.status = 'failed'
          AND (o.payload->>'treeId' = $1 OR s.aggregate_id LIKE '%' || $1 || '%')`,
      [isolatedId]
    );
    projectionFailures += rows.length;
    failureRows.push(...rows.slice(0, 3).map((row) => `${row.aggregate_id}: ${short(row.last_error, 80)}`));
  }
  check('DB-006', 'no projection failures are recorded for the isolated trees',
    outboxSettled && projectionFailures === 0,
    {
      expected: 'outbox settles and zero sync_status=failed rows for this run',
      actual: JSON.stringify({ outboxSettled, batches: drain.batches, failures: projectionFailures }),
      evidence: failureRows.join(' | ') || 'no failed projection rows',
      files: ['scripts/qa/phase-09-db-realtime.mjs', 'backend/services/syncWorker.js'],
      fix: 'The QA phase connects Mongoose and drains the real sync worker instead of relying on a 20-second wall-clock wait during a global outbox backlog.',
      retest: 'node scripts/qa/phase-09-db-realtime.mjs',
    });

  const mongoCounts = {};
  try {
    state.mongo = new MongoClient(MONGODB_URI);
    await state.mongo.connect();
    const mongoDb = state.mongo.db(MONGODB_DB);
    for (const [collection, filter] of [
      ['tree_snapshots', { treeId: importedTree?.id }],
      ['graph_documents', { treeId: importedTree?.id }],
      ['import_staging', { treeId: importedTree?.id }],
      ['relationship_cache', { treeId: importedTree?.id }],
    ]) {
      mongoCounts[collection] = await mongoDb.collection(collection).countDocuments(filter);
    }
  } catch (error) {
    mongoCounts.error = error.message;
  }
  check('DB-007', 'Mongo holds all four derived projections for the isolated tree',
    Boolean(importedTree?.id) && importResult.status === 201 && analysis.status === 200
      && ['tree_snapshots', 'graph_documents', 'import_staging', 'relationship_cache']
        .every((collection) => Number(mongoCounts[collection]) > 0),
    {
      expected: 'tree_snapshots, graph_documents, import_staging and relationship_cache each > 0',
      actual: JSON.stringify(mongoCounts),
      evidence: `treeId=${importedTree?.id || 'missing'}; analysisStatus=${analysis.status}; drainedBatches=${drain.batches}`,
      files: ['scripts/qa/phase-09-db-realtime.mjs', 'backend/services/syncWorker.js'],
      fix: 'Projection assertions now run after the real outbox drain for this isolated tree, not before a backlogged worker catches up.',
      retest: 'node scripts/qa/phase-09-db-realtime.mjs',
    });

  const tursoCounts = {};
  try {
    state.turso = createClient({ url: TURSO_URL, authToken: TURSO_TOKEN });
    const metadata = await state.turso.execute({
      sql: 'SELECT count(*) AS n FROM backup_metadata WHERE tree_id = ?',
      args: [importedTree?.id || null],
    });
    const snapshots = await state.turso.execute({
      sql: 'SELECT count(*) AS n FROM archived_snapshots WHERE tree_id = ?',
      args: [importedTree?.id || null],
    });
    tursoCounts.backupMetadata = Number(metadata.rows[0]?.n || 0);
    tursoCounts.archivedSnapshots = Number(snapshots.rows[0]?.n || 0);
  } catch (error) {
    tursoCounts.error = error.message;
  }
  check('DB-008', 'Turso archival backup metadata exists for the isolated tree',
    Boolean(importedTree?.id) && tursoCounts.backupMetadata > 0,
    {
      expected: 'backup_metadata row with the isolated tree_id',
      actual: JSON.stringify(tursoCounts),
      evidence: `treeId=${importedTree?.id || 'missing'}; drainedBatches=${drain.batches}`,
      files: ['scripts/qa/phase-09-db-realtime.mjs', 'backend/services/syncWorker.js'],
      fix: 'Projection assertions now run after the real outbox drain for this isolated tree, not before a backlogged worker catches up.',
      retest: 'node scripts/qa/phase-09-db-realtime.mjs',
    });

  // --- Realtime -------------------------------------------------------------
  const outsider = await registerUser('qa09-outsider');
  state.userIds.push(outsider.user.id);
  const outsiderSocket = await connectSocket(outsider.token);
  const deniedJoin = await emitAck(outsiderSocket, 'tree:join', { treeId: tree.id });
  check('RT-001', 'non-collaborator socket join is rejected',
    deniedJoin.ok === false,
    {
      expected: 'ack ok=false for a user with no grant and no ownership',
      actual: JSON.stringify(deniedJoin),
      evidence: `treeId=${tree.id}`,
    });
  outsiderSocket.disconnect();

  const collaborator = await registerUser('qa09-collaborator');
  state.userIds.push(collaborator.user.id);
  const collaboratorInvite = await api(`/invites/tree/${tree.id}`, {
    method: 'POST', token: owner.token,
    body: { email: collaborator.email, role: 'editor' },
  });
  const collaboratorToken = String(collaboratorInvite.data?.inviteUrl || '').split('/invite/')[1];
  const accepted = await api(`/invites/accept/${collaboratorToken}`, {
    method: 'POST', token: collaborator.token,
  });
  check('SHARE-PREREQ-RT', 'realtime collaborator accepted the isolated invite', accepted.status === 200, {
    expected: 'HTTP 200',
    actual: `HTTP ${accepted.status}`,
  });

  const ownerSocket = await connectSocket(owner.token);
  const collaboratorSocket = await connectSocket(collaborator.token);
  const ownerJoin = await emitAck(ownerSocket, 'tree:join', { treeId: tree.id });
  const collaboratorJoin = await emitAck(collaboratorSocket, 'tree:join', { treeId: tree.id });
  check('RT-002', 'two collaborators appear in the tree presence room',
    ownerJoin.ok === true && collaboratorJoin.ok === true
      && Array.isArray(collaboratorJoin.users) && collaboratorJoin.users.length === 2,
    {
      expected: 'two presence users after both sockets join',
      actual: JSON.stringify({ owner: ownerJoin.ok, collaborator: collaboratorJoin.ok, users: collaboratorJoin.users?.length }),
      evidence: `treeId=${tree.id}`,
    });

  const cursorEvent = nextEvent(collaboratorSocket, 'cursor:move');
  ownerSocket.emit('cursor:move', { treeId: tree.id, position: { x: 120, y: 240 }, nodeId: null });
  const cursor = await cursorEvent;
  check('RT-003', 'cursor coordinates are relayed to the other session',
    Boolean(cursor) && String(cursor.treeId) === String(tree.id)
      && cursor.position?.x === 120 && cursor.position?.y === 240
      && String(cursor.user?.id) === String(owner.user.id),
    {
      expected: 'x=120, y=240 with the broadcaster identity and tree id',
      actual: JSON.stringify(cursor ? { treeId: cursor.treeId, position: cursor.position, userId: cursor.user?.id } : null),
    });

  const changedEvent = nextEvent(collaboratorSocket, 'tree:changed');
  const realtimePersonName = unique('rt-person');
  const realtimeWrite = await api('/members', {
    method: 'POST', token: owner.token,
    body: { treeId: tree.id, originalName: realtimePersonName },
  });
  const changed = await changedEvent;
  const committedPerson = await pgOne('SELECT id FROM people WHERE id = $1', [realtimeWrite.data?.person?.id]);
  check('RT-004', 'person.created is emitted after REST commit and identifies the REST actor',
    realtimeWrite.status === 201 && Boolean(committedPerson)
      && changed?.action === 'person.created'
      && String(changed.treeId) === String(tree.id)
      && String(changed.actorId) === String(owner.user.id),
    {
      expected: 'tree:changed person.created, actorId=owner, Neon row already committed',
      actual: JSON.stringify({
        http: realtimeWrite.status,
        committed: Boolean(committedPerson),
        event: changed ? { action: changed.action, treeId: changed.treeId, actorId: changed.actorId, personId: changed.details?.personId } : null,
      }),
    });

  const otherTree = await createTree(owner.token, `QA09 Other ${unique('tree')}`);
  state.trees.push({ id: otherTree.id, token: owner.token });
  const otherSocket = await connectSocket(owner.token);
  const otherJoin = await emitAck(otherSocket, 'tree:join', { treeId: otherTree.id });
  const leakEvent = nextEvent(otherSocket, 'tree:changed', 1800);
  await api('/members', {
    method: 'POST', token: owner.token,
    body: { treeId: tree.id, originalName: unique('rt-scoped-person') },
  });
  const leaked = await leakEvent;
  check('RT-005', 'tree events are scoped to the joined tree room',
    otherJoin.ok === true && leaked === null,
    {
      expected: 'no tree:changed delivered to a socket joined only to a different tree',
      actual: JSON.stringify({ otherJoin: otherJoin.ok, leaked: leaked ? { action: leaked.action, treeId: leaked.treeId } : null }),
      evidence: `sourceTree=${tree.id}; otherTree=${otherTree.id}`,
    });

  const removalNotice = nextEvent(collaboratorSocket, 'user:event');
  const presenceAfterRemoval = nextEvent(ownerSocket, 'tree:presence', 4000);
  const removal = await api(`/invites/collaborators/${tree.id}/${collaborator.user.id}`, {
    method: 'DELETE', token: owner.token,
  });
  const removalEvent = await removalNotice;
  const presence = await presenceAfterRemoval;
  const rejoinedAfterRemoval = await emitAck(collaboratorSocket, 'tree:join', { treeId: tree.id });
  check('RT-006', 'removed collaborator is notified and force-leaves the room',
    removal.status === 200 && removalEvent?.type === 'collaborator.removed'
      && Array.isArray(presence?.users) && presence.users.length === 1
      && rejoinedAfterRemoval.ok === false,
    {
      expected: 'user:event collaborator.removed, presence drops to one, rejoin denied',
      actual: JSON.stringify({
        removalStatus: removal.status,
        noticeType: removalEvent?.type,
        presenceUsers: presence?.users?.length,
        rejoinOk: rejoinedAfterRemoval.ok,
      }),
    });

  const peopleBeforeFakeWrite = await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [tree.id]);
  const fakeName = unique('socket-forged-person');
  ownerSocket.emit('person:create', { treeId: tree.id, originalName: fakeName });
  ownerSocket.emit('member:create', { treeId: tree.id, originalName: fakeName });
  ownerSocket.emit('relationship:create', { treeId: tree.id, source: cycleSubject.id, target: cycleChild?.id });
  await wait(600);
  const peopleAfterFakeWrite = await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [tree.id]);
  const fakeRows = await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1 AND original_name = $2', [tree.id, fakeName]);
  check('RT-007', 'socket emit cannot mutate authoritative data',
    peopleAfterFakeWrite === peopleBeforeFakeWrite && fakeRows === 0,
    {
      expected: 'made-up write events leave Neon people count unchanged',
      actual: JSON.stringify({ before: peopleBeforeFakeWrite, after: peopleAfterFakeWrite, forgedRows: fakeRows }),
      evidence: 'events emitted: person:create, member:create, relationship:create',
    });

  info('phase 09 isolated trees', isolatedTreeIds.join(', '));
}

main()
  .catch((error) => {
    check('PHASE-09-RUNTIME', 'phase 09 script completes without crashing', false, {
      expected: 'no uncaught exception',
      actual: short(error.stack || error.message, 500),
    });
  })
  .finally(async () => {
    try {
      await cleanup();
    } catch (error) {
      check('PHASE-09-CLEANUP', 'phase 09 fixtures removed', false, {
        expected: 'all isolated trees deleted',
        actual: short(error.message, 300),
      });
    }
    try {
      await close();
    } finally {
      finish('phase-09-db-realtime');
    }
  });
