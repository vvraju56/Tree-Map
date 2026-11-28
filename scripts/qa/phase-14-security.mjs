/**
 * QA phase 14 — live security checks (CORS, JWT config, injection, uploads,
 * authorization, token lifecycle, invite token storage).
 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  api, check, info, finish, close, wait, unique, STAMP, BASE, JWT_SECRET,
  registerUser, loginUser, createTree, deleteTree, addMember,
  pgAll, pgOne, pgCount, expiredToken, ADMIN_EMAIL, ADMIN_PASSWORD,
} from './lib.mjs';

const requireFrontend = createRequire(new URL('../../frontend/package.json', import.meta.url));
const { io } = requireFrontend('socket.io-client');

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const trees = [];
const userIds = [];
const sockets = [];
let ownerToken = null;
let adminToken = null;

const brief = (value) => {
  try { return String(JSON.stringify(value)).slice(0, 800); } catch { return String(value).slice(0, 800); }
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

function multipart(filename, mime, payload, boundary) {
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n`
    + `Content-Type: ${mime}\r\n\r\n`
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return Buffer.concat([head, Buffer.isBuffer(payload) ? payload : Buffer.from(payload), tail]);
}

function connectSocket(token) {
  return new Promise((resolve, reject) => {
    const socket = io(new URL(BASE).origin, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: false,
      timeout: 5000,
    });
    const timer = setTimeout(() => reject(new Error('socket connect timeout')), 6000);
    socket.once('connect', () => {
      clearTimeout(timer);
      sockets.push(socket);
      resolve(socket);
    });
    socket.once('connect_error', (error) => {
      clearTimeout(timer);
      socket.disconnect();
      reject(error);
    });
  });
}

function emitAck(socket, event, payload, timeout = 5000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, message: `${event} ack timeout` }), timeout);
    socket.emit(event, payload, (result) => {
      clearTimeout(timer);
      resolve(result || {});
    });
  });
}

/** Resolve only on the requested tree:changed action; other actions are ignored. */
function nextTreeChanged(socket, action, timeout = 1500) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.off('tree:changed', handler);
      resolve(null);
    }, timeout);
    const handler = (payload) => {
      if (payload?.action !== action) return;
      clearTimeout(timer);
      socket.off('tree:changed', handler);
      resolve(payload);
    };
    socket.on('tree:changed', handler);
  });
}

function nextUserEvent(socket, type, timeout = 1500) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.off('user:event', handler);
      resolve(null);
    }, timeout);
    const handler = (payload) => {
      if (payload?.type !== type) return;
      clearTimeout(timer);
      socket.off('user:event', handler);
      resolve(payload);
    };
    socket.on('user:event', handler);
  });
}

async function waitForAuditCount(sql, params, minimum = 1, timeout = 3000) {
  const deadline = Date.now() + timeout;
  let count = await pgCount(sql, params);
  while (count < minimum && Date.now() < deadline) {
    await wait(100);
    count = await pgCount(sql, params);
  }
  return count;
}

async function cleanup() {
  for (const socket of sockets.splice(0)) {
    try { socket.disconnect(); } catch { /* already gone */ }
  }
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
  info('phase', '14 security');
  const allowedOrigin = String(process.env.FRONTEND_URL || 'http://localhost:5173')
    .split(',')[0].trim();
  const allowedCors = await api('/health', { headers: { Origin: allowedOrigin } });
  const blockedCors = await api('/health', { headers: { Origin: 'https://evil.example.invalid' } });
  check('SEC-001', 'CORS reflects the allowed FRONTEND_URL origin and rejects an unexpected origin',
    allowedCors.status === 200 && allowedCors.headers.get('access-control-allow-origin') === allowedOrigin
      && blockedCors.status === 200 && blockedCors.headers.get('access-control-allow-origin') !== 'https://evil.example.invalid', {
        expected: `allowed=${allowedOrigin} reflected; evil origin not reflected`,
        actual: `allowed=${allowedCors.headers.get('access-control-allow-origin')}, evil=${blockedCors.headers.get('access-control-allow-origin')}`,
      });

  const secretProbe = spawnSync(process.execPath, [
    '-e', "require('./backend/utils/jwtSecret').jwtSecret(); console.log('UNEXPECTED-SUCCESS')",
  ], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: '' },
    timeout: 15000,
  });
  check('SEC-002', 'production JWT secret fails closed when JWT_SECRET is missing',
    secretProbe.status !== 0 && !/UNEXPECTED-SUCCESS/.test(secretProbe.stdout || '')
      && /JWT_SECRET must be set/i.test(`${secretProbe.stderr || ''}`), {
        expected: 'non-zero exit and JWT_SECRET configuration error on stderr',
        actual: `exit=${secretProbe.status}, stderr=${String(secretProbe.stderr || '').trim().slice(0, 240)}`,
      });

  const owner = await registerUser('p14-owner');
  ownerToken = owner.token;
  const ownerId = String(owner.user.id);
  userIds.push(ownerId);
  const tree = await createTree(ownerToken, `Qa14 Security ${STAMP}`);
  trees.push(tree.id);

  const injection = `x' OR 1=1; DROP TABLE people; -- ${STAMP}`;
  const search = await api(`/people/search?q=${encodeURIComponent(injection)}&treeId=${tree.id}`, { token: ownerToken });
  const created = await api('/members', {
    method: 'POST', token: ownerToken,
    body: { treeId: tree.id, originalName: injection },
  });
  const stillThere = await pgCount('SELECT count(*)::int AS n FROM people WHERE tree_id = $1', [tree.id]);
  const sqlError = /syntax error|unterminated|relation .* does not exist/i.test(
    `${search.data?.message || ''} ${created.data?.message || ''}`
  );
  check('SEC-003', 'SQL injection strings in q/name fields are parameterized and leave no DB damage',
    [200, 400].includes(search.status) && [200, 201, 400].includes(created.status)
      && stillThere >= 1 && !sqlError, {
        expected: 'search HTTP 200/400, create accepted or rejected cleanly, people table intact',
        actual: `search=${search.status}, create=${created.status}, peopleRows=${stillThere}, sqlError=${sqlError}`,
      });

  const xss = `<script>alert('${STAMP}')</script>`;
  const xssPerson = await api('/members', {
    method: 'POST', token: ownerToken, body: { treeId: tree.id, originalName: xss },
  });
  const people = await api(`/trees/${tree.id}/people`, { token: ownerToken });
  const apiRaw = JSON.stringify(people.data || {}).includes('<script>');
  const apiEscaped = JSON.stringify(people.data || {}).includes('&lt;script&gt;');
  const pdf = await api(`/trees/${tree.id}/export/pdf`, { token: ownerToken });
  const pdfBytes = Buffer.isBuffer(pdf.data) ? pdf.data : Buffer.alloc(0);
  const pdfRaw = pdfBytes.includes('<script>');
  check('SEC-004', 'XSS payload in a person name is escaped/sanitized in API responses and exports',
    xssPerson.status === 201 && !apiRaw && !pdfRaw, {
      expected: 'no raw <script> in the people API response or PDF export bytes',
      actual: `create=${xssPerson.status}, apiRawScript=${apiRaw}, apiEscaped=${apiEscaped}, pdfRawScript=${pdfRaw}, pdfStatus=${pdf.status}`,
      detail: `PDF export raw script=${pdfRaw}; API raw script=${apiRaw}; escaped entity present=${apiEscaped}`,
      evidence: `probe=${xss}`,
      fix: apiRaw ? 'Escape or strip HTML tags before serializing person names in API responses.' : '',
      retest: 'node scripts/qa/phase-14-security.mjs',
    });

  const serverSource = readFileSync(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const rateSource = readFileSync(new URL('../../backend/middleware/rateLimits.js', import.meta.url), 'utf8');
  const generalOverride = /process\.env\.GENERAL_RATE_LIMIT/.test(serverSource)
    && /Number\.isFinite\(configuredGeneralLimit\)/.test(serverSource)
    && !/generalLimiter/.test(rateSource);
  check('SEC-005', 'global REST limiter honors GENERAL_RATE_LIMIT (source inspection; no shared bucket exhaustion)',
    generalOverride, {
      expected: 'server.js derives generalLimiter.limit from GENERAL_RATE_LIMIT when >= 1',
      actual: generalOverride ? 'override logic present in backend/server.js' : 'override logic not found',
      evidence: 'Behavioral exhaustion is intentionally skipped to avoid poisoning the shared dev rate-limit bucket.',
    });

  const boundary = `----Qa14${STAMP.replace(/[^a-zA-Z0-9]/g, '')}`;
  const oversized = multipart('oversize.kinmap', 'application/json', Buffer.alloc(10 * 1024 * 1024 + 64, 0x7b), boundary);
  const oversizedResult = await api('/trees/import', {
    method: 'POST', token: ownerToken, raw: true, body: oversized,
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
  });
  check('SEC-006', 'multipart upload above 10MB is rejected with 400/413',
    [400, 413].includes(oversizedResult.status), {
      expected: 'HTTP 400 or 413 for a >10MB multipart body',
      actual: `HTTP ${oversizedResult.status} (${oversizedResult.data?.message || ''}), bytes=${oversized.byteLength}`,
    });

  const me = await api('/auth/me', { token: ownerToken });
  const treeRead = await api(`/trees/${tree.id}`, { token: ownerToken });
  const exportRead = await api(`/trees/${tree.id}/export?format=kinmap`, { token: ownerToken });
  const secrets = [
    ...sensitiveKeys(me.data), ...sensitiveKeys(treeRead.data), ...sensitiveKeys(exportRead.data),
  ];
  const rawExport = JSON.stringify(exportRead.data || {});
  const secretText = ['passwordHash', 'serviceAccount', 'FIREBASE_PRIVATE_KEY', 'JWT_SECRET']
    .filter((needle) => rawExport.includes(needle) || JSON.stringify(me.data || {}).includes(needle));
  check('SEC-007', 'secrets are absent from API responses and export payloads',
    secrets.length === 0 && secretText.length === 0, {
      expected: 'no credential keys or secret literals in responses/export',
      actual: `keys=${secrets.join(',') || 'none'}, literals=${secretText.join(',') || 'none'}`,
    });

  const traversal = multipart('../../../../etc/passwd.exe', 'application/x-msdownload', '{"format":"kinmap"}', boundary);
  const traversalResult = await api('/trees/import', {
    method: 'POST', token: ownerToken, raw: true, body: traversal,
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
  });
  check('SEC-008', 'upload path traversal / invalid MIME is rejected',
    [400, 413].includes(traversalResult.status)
      && /type|filename|json|kinmap/i.test(String(traversalResult.data?.message || '')), {
        expected: 'HTTP 400 with an explicit filename/MIME validation message',
        actual: `HTTP ${traversalResult.status} (${traversalResult.data?.message || ''})`,
      });

  const logout = await api('/auth/logout', { method: 'POST', token: ownerToken });
  const afterLogout = await api('/auth/me', { token: ownerToken });
  const expired = await api('/auth/me', { token: expiredToken(ownerId) });
  check('SEC-009', 'token revocation and expired-token rejection are enforced',
    logout.status === 200 && afterLogout.status === 401 && expired.status === 401, {
      expected: 'logout 200; revoked and expired tokens both 401',
      actual: `logout=${logout.status}, revoked=${afterLogout.status}, expired=${expired.status}`,
      evidence: `JWT_SECRET configured locally=${Boolean(JWT_SECRET)}`,
    });
  // Re-register a fresh owner token for the remaining owner-only checks.
  ownerToken = (await loginUser(owner.email, 'QaPassw0rd!')).token;

  adminToken = (await loginUser(ADMIN_EMAIL, ADMIN_PASSWORD)).token;
  const suspended = await registerUser('p14-suspended');
  const suspendedId = String(suspended.user.id);
  userIds.push(suspendedId);
  const suspendUpdate = await api(`/admin/users/${suspendedId}`, {
    method: 'PUT', token: adminToken, body: { status: 'suspended' },
  });
  const suspendedRead = await api('/auth/me', { token: suspended.token });
  check('SEC-010', 'suspended user cannot access protected routes',
    suspendUpdate.status === 200 && suspendedRead.status === 401
      && /suspended/i.test(String(suspendedRead.data?.message || '')), {
        expected: 'admin suspends account; /auth/me → 401 "This account is suspended"',
        actual: `update=${suspendUpdate.status}, me=${suspendedRead.status} (${suspendedRead.data?.message || ''})`,
      });

  const viewer = await registerUser('p14-viewer');
  userIds.push(String(viewer.user.id));
  const viewerInvite = await api(`/invites/tree/${tree.id}`, {
    method: 'POST', token: ownerToken, body: { email: viewer.email, role: 'viewer' },
  });
  const inviteRaw = String(viewerInvite.data?.inviteUrl || '').split('/invite/')[1];
  const viewerAccept = inviteRaw
    ? await api(`/invites/accept/${inviteRaw}`, { method: 'POST', token: viewer.token })
    : { status: 0 };
  const grantsBefore = await pgAll(
    'SELECT user_id, permission FROM tree_permissions WHERE tree_id = $1 ORDER BY user_id, permission', [tree.id]
  );
  const escalateMember = await api('/members', {
    method: 'POST', token: viewer.token,
    body: {
      treeId: tree.id, originalName: `Qa14 Escalation ${STAMP}`,
      role: 'admin', isAdmin: true, permissions: ['tree.edit', 'tree.delete'], ownerId: viewer.user.id,
    },
  });
  const escalateTree = await api(`/trees/${tree.id}`, {
    method: 'PUT', token: viewer.token,
    body: { title: `Qa14 Escalated ${STAMP}`, role: 'admin', isAdmin: true },
  });
  const grantsAfter = await pgAll(
    'SELECT user_id, permission FROM tree_permissions WHERE tree_id = $1 ORDER BY user_id, permission', [tree.id]
  );
  const ownerAfter = await pgOne('SELECT owner_id FROM family_trees WHERE id = $1', [tree.id]);
  check('SEC-011', 'tree permission escalation via body role/admin fields is ignored',
    viewerAccept.status === 200 && [400, 403].includes(escalateMember.status)
      && [400, 403].includes(escalateTree.status)
      && brief(grantsBefore) === brief(grantsAfter) && String(ownerAfter?.owner_id) === ownerId, {
        expected: 'viewer write attempts denied; grants and owner unchanged',
        actual: `accept=${viewerAccept.status}, member=${escalateMember.status}, tree=${escalateTree.status}, grants=${grantsAfter.length}, ownerChanged=${String(ownerAfter?.owner_id) !== ownerId}`,
      });

  const inviteEmail = `${unique('p14-token')}@kinmap.test`;
  const tokenInvite = await api(`/invites/tree/${tree.id}`, {
    method: 'POST', token: ownerToken, body: { email: inviteEmail, role: 'viewer' },
  });
  const rawToken = String(tokenInvite.data?.inviteUrl || '').split('/invite/')[1];
  const inviteRows = await pgAll('SELECT * FROM tree_invitations WHERE tree_id = $1 AND email = $2', [tree.id, inviteEmail]);
  const expectedHash = rawToken ? createHash('sha256').update(rawToken).digest('hex') : '';
  const columns = inviteRows.length
    ? await pgAll(
      'SELECT column_name FROM information_schema.columns WHERE table_name = $1 ORDER BY column_name',
      ['tree_invitations']
    )
    : [];
  const rawStored = inviteRows.some((row) => Object.values(row).some((value) => String(value) === rawToken));
  const rawColumn = columns.some((column) => /^(token|raw_token|invite_token)$/i.test(column.column_name));
  check('SEC-012', 'raw invite token is not stored in Neon; only its hash is',
    tokenInvite.status === 201 && Boolean(rawToken) && inviteRows.length === 1
      && inviteRows[0].token_hash === expectedHash && !rawStored && !rawColumn, {
        expected: 'one invite row with token_hash = sha256(raw) and no raw token column/value',
        actual: `invite=${tokenInvite.status}, row=${inviteRows.length}, hashMatch=${inviteRows[0]?.token_hash === expectedHash}, rawStored=${rawStored}, rawColumn=${rawColumn}`,
      });

  // --- Fake-success write guards: repeated mutations must be 4xx and silent ---
  const ownerSocket = await connectSocket(ownerToken);
  const ownerJoin = await emitAck(ownerSocket, 'tree:join', { treeId: tree.id });

  const linkTarget = await createTree(ownerToken, `Qa14 Link ${STAMP}`);
  trees.push(linkTarget.id);
  const linkCreate = await api(`/trees/${tree.id}/links`, {
    method: 'POST', token: ownerToken, body: { treeId: linkTarget.id },
  });
  const linkRowsSql = `SELECT count(*)::int AS n FROM tree_links
     WHERE (tree_a = $1 AND tree_b = $2) OR (tree_a = $2 AND tree_b = $1)`;
  const unlinkAuditSql = `SELECT count(*)::int AS n FROM activity_logs
     WHERE action = 'tree.unlinked' AND tree_id = $1 AND details->>'linkedTreeId' = $2`;

  const firstUnlinkEvent = nextTreeChanged(ownerSocket, 'tree.unlinked', 3000);
  const firstUnlink = await api(`/trees/${tree.id}/links/${linkTarget.id}`, {
    method: 'DELETE', token: ownerToken,
  });
  const firstUnlinkNotice = await firstUnlinkEvent;
  const unlinkAuditAfterFirst = await waitForAuditCount(unlinkAuditSql, [tree.id, linkTarget.id]);
  const secondUnlinkEvent = nextTreeChanged(ownerSocket, 'tree.unlinked', 1200);
  const secondUnlink = await api(`/trees/${tree.id}/links/${linkTarget.id}`, {
    method: 'DELETE', token: ownerToken,
  });
  const unexpectedUnlinkNotice = await secondUnlinkEvent;
  const unlinkAuditAfterSecond = await pgCount(unlinkAuditSql, [tree.id, linkTarget.id]);
  const remainingLinks = await pgCount(linkRowsSql, [tree.id, linkTarget.id]);
  check('SEC-013', 'repeated tree-link deletion returns 404 with no second realtime/audit side effect',
    ownerJoin.ok === true && linkCreate.status === 201 && firstUnlink.status === 200
      && firstUnlinkNotice?.action === 'tree.unlinked'
      && secondUnlink.status === 404 && secondUnlink.data?.message === 'Tree link not found'
      && unexpectedUnlinkNotice === null && remainingLinks === 0
      && unlinkAuditAfterFirst === 1 && unlinkAuditAfterSecond === unlinkAuditAfterFirst,
    {
      expected: 'first DELETE 200 + tree:changed, second DELETE 404 with no tree:changed/audit row and zero links',
      actual: JSON.stringify({
        join: ownerJoin.ok,
        linkCreate: linkCreate.status,
        firstUnlink: firstUnlink.status,
        firstNotice: firstUnlinkNotice?.action || null,
        secondUnlink: secondUnlink.status,
        secondMessage: secondUnlink.data?.message,
        unexpectedNotice: Boolean(unexpectedUnlinkNotice),
        remainingLinks,
        auditBefore: unlinkAuditAfterFirst,
        auditAfter: unlinkAuditAfterSecond,
      }),
      evidence: `treeA=${tree.id}; treeB=${linkTarget.id}`,
      files: ['backend/controllers/treeLinkController.js', 'backend/repositories/NeonRepository.js'],
      fix: 'Return 404 when no link row was deleted and emit only after a real deletion.',
      retest: 'node scripts/qa/phase-14-security.mjs',
    });

  const revokeTarget = await registerUser('p14-revoke');
  const revokeId = String(revokeTarget.user.id);
  userIds.push(revokeId);
  const revokeInvite = await api(`/invites/tree/${tree.id}`, {
    method: 'POST', token: ownerToken, body: { email: revokeTarget.email, role: 'viewer' },
  });
  const revokeInviteId = revokeInvite.data?.invite?.id;
  const revokeAuditSql = `SELECT count(*)::int AS n FROM activity_logs
     WHERE action = 'collaborator.invite_revoked' AND details->>'inviteId' = $1`;

  const firstRevokeEvent = nextTreeChanged(ownerSocket, 'invite.revoked', 3000);
  const firstRevoke = await api(`/invites/${revokeInviteId}`, {
    method: 'DELETE', token: ownerToken,
  });
  const firstRevokeNotice = await firstRevokeEvent;
  const revokeAuditAfterFirst = await waitForAuditCount(revokeAuditSql, [revokeInviteId]);
  const secondRevokeEvent = nextTreeChanged(ownerSocket, 'invite.revoked', 1200);
  const secondRevoke = await api(`/invites/${revokeInviteId}`, {
    method: 'DELETE', token: ownerToken,
  });
  const unexpectedRevokeNotice = await secondRevokeEvent;
  const revokeAuditAfterSecond = await pgCount(revokeAuditSql, [revokeInviteId]);
  const revokedRow = await pgOne('SELECT status FROM tree_invitations WHERE id = $1', [revokeInviteId]);
  check('SEC-014', 'repeated invite revocation returns 409 with no second realtime/audit side effect',
    revokeInvite.status === 201 && firstRevoke.status === 200
      && firstRevokeNotice?.action === 'invite.revoked'
      && secondRevoke.status === 409 && /already been revoked/i.test(String(secondRevoke.data?.message || ''))
      && unexpectedRevokeNotice === null && revokedRow?.status === 'revoked'
      && revokeAuditAfterFirst === 1 && revokeAuditAfterSecond === revokeAuditAfterFirst,
    {
      expected: 'first DELETE 200 + tree:changed, second DELETE 409 with no tree:changed/audit row, status revoked',
      actual: JSON.stringify({
        inviteCreate: revokeInvite.status,
        firstRevoke: firstRevoke.status,
        firstNotice: firstRevokeNotice?.action || null,
        secondRevoke: secondRevoke.status,
        secondMessage: secondRevoke.data?.message,
        unexpectedNotice: Boolean(unexpectedRevokeNotice),
        storedStatus: revokedRow?.status,
        auditBefore: revokeAuditAfterFirst,
        auditAfter: revokeAuditAfterSecond,
      }),
      evidence: `inviteId=${revokeInviteId || 'missing'}; treeId=${tree.id}`,
      files: ['backend/controllers/invitationController.js'],
      fix: 'Return 409 with a clear message and skip audit/realtime when no invite state changed.',
      retest: 'node scripts/qa/phase-14-security.mjs',
    });

  const removalTarget = await registerUser('p14-remove');
  const removalId = String(removalTarget.user.id);
  userIds.push(removalId);
  const removalInvite = await api(`/invites/tree/${tree.id}`, {
    method: 'POST', token: ownerToken, body: { email: removalTarget.email, role: 'viewer' },
  });
  const removalToken = String(removalInvite.data?.inviteUrl || '').split('/invite/')[1];
  const removalAccept = removalToken
    ? await api(`/invites/accept/${removalToken}`, { method: 'POST', token: removalTarget.token })
    : { status: 0 };
  const removalSocket = await connectSocket(removalTarget.token);
  const removalJoin = await emitAck(removalSocket, 'tree:join', { treeId: tree.id });
  const removalTreeEvent = nextTreeChanged(ownerSocket, 'collaborator.removed', 3000);
  const removalUserEvent = nextUserEvent(removalSocket, 'collaborator.removed', 3000);
  const firstRemoval = await api(`/invites/collaborators/${tree.id}/${removalId}`, {
    method: 'DELETE', token: ownerToken,
  });
  const [firstRemovalNotice, firstRemovalUserNotice] = await Promise.all([
    removalTreeEvent, removalUserEvent,
  ]);
  const removalAuditSql = `SELECT count(*)::int AS n FROM activity_logs
     WHERE action = 'collaborator.removed' AND tree_id = $1 AND details->>'userId' = $2`;
  const removalAuditAfterFirst = await waitForAuditCount(removalAuditSql, [tree.id, removalId]);
  const repeatedTreeEvent = nextTreeChanged(ownerSocket, 'collaborator.removed', 1200);
  const repeatedUserEvent = nextUserEvent(removalSocket, 'collaborator.removed', 1200);
  const secondRemoval = await api(`/invites/collaborators/${tree.id}/${removalId}`, {
    method: 'DELETE', token: ownerToken,
  });
  const [unexpectedRemovalNotice, unexpectedRemovalUserNotice] = await Promise.all([
    repeatedTreeEvent, repeatedUserEvent,
  ]);
  const removalAuditAfterSecond = await pgCount(removalAuditSql, [tree.id, removalId]);
  const remainingGrants = await pgCount(
    'SELECT count(*)::int AS n FROM tree_permissions WHERE tree_id = $1 AND user_id = $2',
    [tree.id, removalId]
  );
  check('SEC-015', 'repeated collaborator removal returns 404 with no second realtime/audit/notification',
    removalAccept.status === 200 && removalJoin.ok === true && firstRemoval.status === 200
      && firstRemovalNotice?.action === 'collaborator.removed'
      && Boolean(firstRemovalUserNotice)
      && secondRemoval.status === 404 && secondRemoval.data?.message === 'Collaborator not found'
      && unexpectedRemovalNotice === null && unexpectedRemovalUserNotice === null
      && remainingGrants === 0
      && removalAuditAfterFirst === 1 && removalAuditAfterSecond === removalAuditAfterFirst,
    {
      expected: 'first DELETE 200 with tree/user events, second DELETE 404 with no events/audit row and zero grants',
      actual: JSON.stringify({
        accept: removalAccept.status,
        join: removalJoin.ok,
        firstRemoval: firstRemoval.status,
        treeNotice: firstRemovalNotice?.action || null,
        userNotice: Boolean(firstRemovalUserNotice),
        secondRemoval: secondRemoval.status,
        secondMessage: secondRemoval.data?.message,
        unexpectedTreeNotice: Boolean(unexpectedRemovalNotice),
        unexpectedUserNotice: Boolean(unexpectedRemovalUserNotice),
        remainingGrants,
        auditBefore: removalAuditAfterFirst,
        auditAfter: removalAuditAfterSecond,
      }),
      evidence: `treeId=${tree.id}; userId=${removalId}`,
      files: ['backend/controllers/invitationController.js', 'backend/repositories/NeonRepository.js'],
      fix: 'Verify the grant and affected rows before auditing, revoking sockets or notifying.',
      retest: 'node scripts/qa/phase-14-security.mjs',
    });
}

try {
  await main();
} catch (error) {
  check('SEC-CRASH', 'phase 14 completed without an unhandled exception', false, {
    expected: 'no exception',
    actual: error?.stack || String(error),
  });
} finally {
  await cleanup();
  await close();
  finish('phase-14-security');
}
