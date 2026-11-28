/**
 * QA phase 17 — final live end-to-end journeys.
 *
 * Exercises a complete isolated product journey, explicit canonical edges and
 * birth order, collaboration grants, guarded cross-tree search, a two-session
 * realtime flow with a third-session leak check, the production-content guard,
 * authoritative DB cleanup assertions, and a final FAIL/❌/429 audit.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  api, check, info, finish, close, wait, unique, STAMP, BASE,
  registerUser, loginUser, createTree, deleteTree, addFamily, listPeople,
  listRelationships, pgCount, ADMIN_EMAIL, ADMIN_PASSWORD,
} from './lib.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const requireBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
const requireFrontend = createRequire(new URL('../../frontend/package.json', import.meta.url));
const { permissionsForRole } = requireBackend('./utils/access');
const { io } = requireFrontend('socket.io-client');
const SOCKET_URL = new URL(BASE).origin;

const trees = [];
const userIds = [];
const sockets = [];
const observedStatuses = [];
const trackedResults = [];

const brief = (value) => {
  try { return String(JSON.stringify(value)).slice(0, 1000); } catch { return String(value).slice(0, 1000); }
};
const sameSet = (actual, expected) => {
  const a = [...new Set((actual || []).map(String))].sort();
  const b = [...new Set(expected)].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
};

async function call(path, options = {}) {
  const result = await api(path, options);
  observedStatuses.push(result.status);
  return result;
}

function phaseCheck(id, label, condition, meta = {}) {
  const ok = Boolean(condition);
  trackedResults.push({ id, status: ok ? 'PASS' : 'FAIL' });
  return check(id, label, ok, meta);
}

function trackTree(tree, token) {
  if (tree?.id) trees.push({ id: tree.id, token });
  return tree;
}

function connect(token) {
  return new Promise((resolve, reject) => {
    const socket = io(SOCKET_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: false,
      timeout: 8000,
    });
    const timer = setTimeout(() => reject(new Error('socket connect timeout')), 9000);
    socket.once('connect', () => { clearTimeout(timer); resolve(socket); });
    socket.once('connect_error', (error) => { clearTimeout(timer); reject(error); });
  });
}

function joinTree(socket, treeId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('tree:join timeout')), 8000);
    socket.emit('tree:join', { treeId }, (result) => {
      clearTimeout(timer);
      if (result?.ok) resolve(result);
      else reject(new Error(result?.message || 'tree join rejected'));
    });
  });
}

function onceEvent(socket, event, timeout, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const onEvent = (payload) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, onEvent);
      resolve(payload);
    };
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`${event} not received`));
    }, timeout);
    socket.on(event, onEvent);
  });
}

function runNpm(script) {
  const command = process.platform === 'win32'
    ? { command: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `npm run ${script}`] }
    : { command: 'npm', args: ['run', script] };
  return spawnSync(command.command, command.args, {
    cwd: ROOT, encoding: 'utf8', timeout: 180000,
    env: { ...process.env, NODE_ENV: process.env.NODE_ENV || 'development' },
  });
}

async function cleanup() {
  for (const socket of sockets.splice(0)) {
    try { socket.disconnect(); } catch { /* best effort */ }
  }
  for (const entry of trees.splice(0)) {
    try { if (entry.token) await deleteTree(entry.token, entry.id); } catch { /* best effort */ }
  }
  try {
    let adminToken;
    try {
      adminToken = (await loginUser(ADMIN_EMAIL, ADMIN_PASSWORD)).token;
    } catch { /* admin cleanup is best effort */ }
    if (adminToken) {
      for (const userId of userIds.splice(0)) {
        try { await api(`/admin/users/${userId}`, { method: 'DELETE', token: adminToken }); } catch { /* best effort */ }
      }
    }
  } catch { /* admin cleanup is best effort */ }
}

async function addRoot(token, tree, label) {
  const result = await addFamily(token, {
    treeId: tree.id, relation: 'root',
    rootPerson: { originalName: `${label} ${STAMP}`, gender: 'male' },
  });
  return result.data?.person?.id || result.data?.subject?.id;
}

async function addRelative(token, tree, relation, subjectId, label, extras = {}) {
  const result = await addFamily(token, {
    treeId: tree.id,
    relation,
    subjectId,
    person: { newPerson: { originalName: `${label} ${STAMP}`, gender: relation === 'wife' || relation === 'mother' || relation === 'sister' ? 'female' : 'male' } },
    ...extras,
  });
  return {
    ok: result.status === 201,
    status: result.status,
    personId: result.data?.person?.id || result.data?.subject?.id,
    data: result.data,
  };
}

async function fullJourney() {
  const owner = await registerUser('p17-owner');
  userIds.push(String(owner.user.id));
  const tree = trackTree(await createTree(owner.token, `Qa17 Journey ${STAMP}`), owner.token);
  const steps = {};

  const rootId = await addRoot(owner.token, tree, 'Qa17 Root');
  steps.registerCreate = Boolean(owner.token && tree.id && rootId);

  const father = await addRelative(owner.token, tree, 'father', rootId, 'Qa17 Father');
  const mother = await addRelative(owner.token, tree, 'mother', rootId, 'Qa17 Mother');
  const child = await addRelative(owner.token, tree, 'son', rootId, 'Qa17 Child');
  steps.fatherMotherChild = father.ok && mother.ok && child.ok && Boolean(child.personId);
  const childId = child.personId;

  // Explicit canonical sibling and spouse edges, plus explicit birth order.
  const sibling = await addRelative(owner.token, tree, 'sister', rootId, 'Qa17 Sister');
  const spouse = await addRelative(owner.token, tree, 'wife', rootId, 'Qa17 Wife');
  const elder = await addRelative(owner.token, tree, 'brother', rootId, 'Qa17 Elder', { relationAge: 'elder' });
  const younger = await addRelative(owner.token, tree, 'brother', rootId, 'Qa17 Younger', { relationAge: 'younger' });
  steps.canonicalEdges = sibling.ok && spouse.ok && Boolean(sibling.personId) && Boolean(spouse.personId);

  const relationships = await listRelationships(owner.token, tree.id);
  const types = relationships.map((rel) => String(rel.relationshipType || rel.type || '').toLowerCase());
  // Canonical storage uses parent→child edges: a "son" addition writes a
  // father edge root→child, and a "sister" addition writes a sibling edge.
  // Shortcut titles (uncle/aunt/nephew/...) must never be stored as rows.
  const parentEdgeToChild = relationships.some((rel) => String(rel.relationshipType || '').toLowerCase() === 'father'
    && String(rel.personA) === String(rootId) && String(rel.personB) === String(childId));
  const noShortcutRows = !types.some((type) => ['uncle', 'aunt', 'nephew', 'niece', 'cousin'].includes(type));
  steps.explicitTypes = ['father', 'mother', 'sibling', 'wife'].every((type) => types.includes(type))
    && parentEdgeToChild && noShortcutRows;
  const people = await listPeople(owner.token, tree.id);
  const orderOf = (id) => {
    const person = people.find((item) => String(item.id) === String(id));
    return person?.birthOrder === undefined || person?.birthOrder === null ? null : Number(person.birthOrder);
  };
  steps.birthOrder = elder.ok && younger.ok
    && orderOf(elder.personId) !== null
    && orderOf(rootId) !== null
    && orderOf(younger.personId) !== null
    && orderOf(elder.personId) < orderOf(rootId)
    && orderOf(younger.personId) > orderOf(rootId);

  const down = await call(`/relationships/find?personA=${rootId}&personB=${childId}`, { token: owner.token });
  const up = await call(`/relationships/find?personA=${childId}&personB=${rootId}`, { token: owner.token });
  steps.analyze = [down, up].some((result) => result.status === 200 && result.data?.result?.found === true);

  const shared = await call(`/trees/share/${tree.id}`, {
    method: 'POST', token: owner.token,
    body: { visibility: 'public', settings: { allowDownload: true } },
  });
  const slug = shared.data?.tree?.publicSlug;
  steps.share = shared.status === 200 && Boolean(slug);

  const viewer = await registerUser('p17-viewer');
  userIds.push(String(viewer.user.id));
  const invite = await call(`/invites/tree/${tree.id}`, {
    method: 'POST', token: owner.token, body: { email: viewer.email, role: 'viewer' },
  });
  const inviteToken = String(invite.data?.inviteUrl || '').split('/invite/')[1];
  const accepted = inviteToken
    ? await call(`/invites/accept/${inviteToken}`, { method: 'POST', token: viewer.token })
    : { status: 0 };
  steps.inviteViewer = invite.status === 201 && accepted.status === 200;

  const viewerTree = await call(`/trees/${tree.id}`, { token: viewer.token });
  const collaborators = await call(`/invites/collaborators/${tree.id}`, { token: owner.token });
  const viewerRecord = (collaborators.data?.collaborators || []).find((person) => String(person.id) === String(viewer.user.id));
  steps.viewerGrants = viewerTree.status === 200
    && sameSet(viewerTree.data?.tree?.permissions, permissionsForRole('viewer'))
    && Boolean(viewerRecord)
    && sameSet(viewerRecord.permissions, permissionsForRole('viewer'));

  // Cross-tree search is denied until the two isolated trees are explicitly linked.
  const otherTree = trackTree(await createTree(owner.token, `Qa17 Other ${STAMP}`), owner.token);
  const otherRootId = await addRoot(owner.token, otherTree, 'Qa17 Other Root');
  const denied = await call(`/relationships/find?personA=${rootId}&personB=${otherRootId}`, { token: owner.token });
  const link = await call(`/trees/${tree.id}/links`, {
    method: 'POST', token: owner.token, body: { treeId: otherTree.id },
  });
  const allowed = await call(`/relationships/find?personA=${rootId}&personB=${otherRootId}`, { token: owner.token });
  steps.crossTreeGuard = denied.status === 403
    && /not linked/i.test(String(denied.data?.message || ''))
    && [201, 200].includes(link.status)
    && allowed.status === 200
    && Boolean(allowed.data?.result)
    && typeof allowed.data.result.found === 'boolean';

  const exported = await call(`/trees/${tree.id}/export?format=kinmap`, { token: owner.token });
  steps.exportKinmap = exported.status === 200 && exported.data?.format === 'kinmap'
    && (exported.data?.people?.length || 0) >= 5;

  const imported = await call('/trees/import', {
    method: 'POST', token: owner.token,
    body: {
      title: `Qa17 Imported Copy ${STAMP}`,
      filename: `${unique('p17-copy')}.kinmap`,
      payload: exported.data,
    },
  });
  const copyId = imported.data?.tree?.id;
  if (copyId) trees.push({ id: copyId, token: owner.token });
  steps.importCopy = imported.status === 201 && Boolean(copyId) && copyId !== tree.id;

  const deleted = await call(`/trees/${tree.id}`, { method: 'DELETE', token: owner.token });
  const dbRows = {
    tree: await pgCount('SELECT count(*)::int AS n FROM family_trees WHERE id = $1', [tree.id]),
    people: await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [tree.id]),
    relationships: await pgCount('SELECT count(*)::int AS n FROM relationships WHERE tree_id = $1', [tree.id]),
    permissions: await pgCount('SELECT count(*)::int AS n FROM tree_permissions WHERE tree_id = $1', [tree.id]),
    invitations: await pgCount('SELECT count(*)::int AS n FROM tree_invitations WHERE tree_id = $1', [tree.id]),
    links: await pgCount('SELECT count(*)::int AS n FROM tree_links WHERE tree_a = $1 OR tree_b = $1', [tree.id]),
  };
  steps.deleteOriginal = deleted.status === 200 && Object.values(dbRows).every((count) => count === 0);
  const originalTreeId = tree.id;
  const treeIndex = trees.findIndex((entry) => entry.id === originalTreeId);
  if (treeIndex >= 0) trees.splice(treeIndex, 1);

  phaseCheck('E2E-001', 'full isolated journey completes every step',
    Object.values(steps).every(Boolean), {
      expected: 'register → tree → canonical parent/sibling/marriage edges (no shortcut rows) → birth order → analyze → share → invite/grants → guarded cross-tree search → export → import → delete → DB rows gone',
      actual: brief(steps),
      evidence: `originalTree=${originalTreeId}, importedCopy=${copyId}, slug=${slug}, storedTypes=${brief([...new Set(types)])}, dbRows=${brief(dbRows)}`,
      fix: 'E2E-001 asserted UI labels ("son"/"sister") as stored row types; canonical storage is root→child father plus sibling, so the check now asserts canonical edges and forbids shortcut rows.',
      retest: 'node scripts/qa/phase-17-final-journey.mjs',
    });
}

async function realtimeJourney() {
  const owner = await registerUser('p17-rt-owner');
  userIds.push(String(owner.user.id));
  const tree = trackTree(await createTree(owner.token, `Qa17 Realtime ${STAMP}`), owner.token);
  await addRoot(owner.token, tree, 'Qa17 Realtime Root');

  const editor = await registerUser('p17-rt-editor');
  const outsider = await registerUser('p17-rt-outsider');
  userIds.push(String(editor.user.id), String(outsider.user.id));

  const invite = await call(`/invites/tree/${tree.id}`, {
    method: 'POST', token: owner.token, body: { email: editor.email, role: 'editor' },
  });
  const inviteToken = String(invite.data?.inviteUrl || '').split('/invite/')[1];
  const accepted = inviteToken
    ? await call(`/invites/accept/${inviteToken}`, { method: 'POST', token: editor.token })
    : { status: 0 };
  const editorTree = await call(`/trees/${tree.id}`, { token: editor.token });
  const grantsOk = editorTree.status === 200
    && sameSet(editorTree.data?.tree?.permissions, permissionsForRole('editor'));

  const outsiderTree = trackTree(await createTree(outsider.token, `Qa17 Unrelated ${STAMP}`), outsider.token);
  const ownerSocket = await connect(owner.token);
  const editorSocket = await connect(editor.token);
  const outsiderSocket = await connect(outsider.token);
  sockets.push(ownerSocket, editorSocket, outsiderSocket);
  await joinTree(ownerSocket, tree.id);
  await joinTree(editorSocket, tree.id);
  // The third session is live and joined to its own tree, never to ours.
  const outsiderJoin = await joinTree(outsiderSocket, outsiderTree.id);

  let leaked = false;
  outsiderSocket.on('tree:changed', () => { leaked = true; });
  const editorEvent = onceEvent(editorSocket, 'tree:changed', 9000,
    (event) => event?.action === 'person.created' && String(event.treeId) === String(tree.id));
  const created = await call('/members', {
    method: 'POST', token: owner.token,
    body: { treeId: tree.id, originalName: `Qa17 Realtime Person ${STAMP}` },
  });
  const event = await editorEvent;
  await wait(900);
  const peopleAfter = await listPeople(editor.token, tree.id);

  phaseCheck('E2E-002', 'owner + editor realtime journey delivers the event without leaking to a third session',
    invite.status === 201 && accepted.status === 200 && grantsOk
      && outsiderJoin.ok === true
      && created.status === 201 && event?.action === 'person.created'
      && String(event?.actorId) === String(owner.user.id)
      && peopleAfter.some((person) => String(person.id) === String(created.data?.person?.id))
      && !leaked, {
        expected: 'editor receives person.created, holds editor grants, sees the REST-created person; unrelated session receives nothing',
        actual: `invite=${invite.status}, accept=${accepted.status}, grants=${grantsOk}, create=${created.status}, event=${event?.action}, actorMatches=${String(event?.actorId) === String(owner.user.id)}, editorPeople=${peopleAfter.length}, leaked=${leaked}`,
      });
}

async function main() {
  info('phase', '17 final journey');
  await fullJourney();
  await realtimeJourney();

  const content = runNpm('verify:content');
  const contentOutput = `${content.stdout || ''}\n${content.stderr || ''}`.trim();
  phaseCheck('E2E-003', 'production-content guard passes',
    content.status === 0, {
      expected: 'npm run verify:content exits 0',
      actual: `exit=${content.status}${content.error ? `, error=${content.error.message}` : ''}`,
      evidence: contentOutput.split('\n').slice(-6).join(' | '),
    });

  const failures = trackedResults.filter((result) => result.status === 'FAIL').length;
  const rate429 = observedStatuses.filter((status) => status === 429).length;
  phaseCheck('E2E-004', 'phase 17 output contains no FAIL/❌/429',
    failures === 0 && rate429 === 0, {
      expected: 'zero failed checks and zero observed HTTP 429 responses in this phase',
      actual: `failures=${failures}, 429s=${rate429}, requestsObserved=${observedStatuses.length}`,
      evidence: `statuses=${brief([...new Set(observedStatuses)])}`,
    });
}

try {
  await main();
} catch (error) {
  phaseCheck('E2E-CRASH', 'phase 17 completed without an unhandled exception', false, {
    expected: 'no exception',
    actual: error?.stack || String(error),
  });
} finally {
  await cleanup();
  finish('phase-17-final-journey');
  await close();
}
