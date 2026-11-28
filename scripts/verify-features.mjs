/**
 * Production-conversion feature verification against a running API.
 *
 * Covers honest auth/Storage failures, member photos, independent imports,
 * duplicate prevention, relationship aliases, notification bookkeeping,
 * admin/announcement/backup endpoints and strict status codes.
 *
 * Usage: node scripts/verify-features.mjs [http://localhost:5000/api]
 * Env: DATABASE_URL, PGSSLMODE, MAIN_ADMIN_EMAIL, MAIN_ADMIN_PASSWORD.
 */
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';

const require = createRequire(new URL('../backend/package.json', import.meta.url));
const { Pool } = require('pg');

const BASE = (process.argv[2] || process.env.API_BASE || 'http://localhost:5000/api').replace(/\/$/, '');
const ADMIN_EMAIL = process.env.MAIN_ADMIN_EMAIL || 'admin@kinmap.app';
const ADMIN_PASSWORD = process.env.MAIN_ADMIN_PASSWORD || 'admin123456';
const DATABASE_URL = process.env.DATABASE_URL || 'postgresql://kinmap:kinmap@127.0.0.1:5432/kinmap';
const PGSSLMODE = process.env.PGSSLMODE || 'disable';

const STAMP = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
// Slightly before process start so all audit rows from this run are included,
// while still excluding older runs from the same script.
const RUN_STARTED_AT = new Date(Date.now() - 2000);
const unique = (prefix) => `${prefix}-${STAMP}`;

// 8-byte PNG signature: deliberately below parseImageDataUrl's 16-byte floor.
const TINY_PNG_BASE64 = 'iVBORw0KGgo=';
// Valid 1x1 PNG (68 bytes, correct PNG magic bytes).
const VALID_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l5sAAAAASUVORK5CYII=';
const VALID_IMAGE = `data:image/png;base64,${VALID_PNG_BASE64}`;
const TINY_IMAGE = `data:image/png;base64,${TINY_PNG_BASE64}`;

let failures = 0;
const check = (condition, label, extra = '') => {
  if (!condition) failures += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'} ${label}${extra ? ` (${extra})` : ''}`);
};
const skip = (label, reason) => console.log(`SKIP ${label} (${reason})`);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const pg = new Pool({
  connectionString: DATABASE_URL,
  ssl: PGSSLMODE === 'disable' ? undefined : { rejectUnauthorized: PGSSLMODE === 'verify-full' },
});

async function pgOne(sql, params = []) {
  const { rows } = await pg.query(sql, params);
  return rows[0] || null;
}

async function pgCount(sql, params = []) {
  const row = await pgOne(sql, params);
  return Number(row?.n || 0);
}

async function waitForRow(label, sql, params, predicate = () => true, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const row = await pgOne(sql, params);
    if (row && predicate(row)) return row;
    await wait(150);
  }
  check(false, label, 'timed out waiting for authoritative database row');
  return null;
}

async function auditExists(action, { userId, treeId, since = RUN_STARTED_AT } = {}) {
  const conditions = ['action = $1'];
  const values = [action];
  if (userId) { values.push(String(userId)); conditions.push(`user_id = $${values.length}`); }
  if (treeId) { values.push(String(treeId)); conditions.push(`tree_id = $${values.length}`); }
  if (since) { values.push(since); conditions.push(`created_at >= $${values.length}`); }
  const row = await pgOne(
    `SELECT id FROM activity_logs WHERE ${conditions.join(' AND ')} LIMIT 1`, values
  );
  return Boolean(row);
}

async function waitForAudit(label, action, options = {}, timeout = 3000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await auditExists(action, options)) {
      check(true, label);
      return true;
    }
    await wait(100);
  }
  check(false, label, `no ${action} audit row since ${RUN_STARTED_AT.toISOString()}`);
  return false;
}

async function request(path, { method = 'GET', token, body, expect } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('json') ? await res.json() : await res.arrayBuffer();
  if (expect !== undefined) {
    const detail = data && typeof data === 'object' && 'message' in data ? String(data.message) : '';
    check(res.status === expect, `${method} ${path} → ${expect}`, `received ${res.status}${detail ? ` (${detail})` : ''}`);
  }
  return { res, data, contentType };
}

async function expectDenied(label, path, { method = 'GET', token, body, status = 403 } = {}) {
  const result = await request(path, { method, token, body });
  check(
    result.res.status === status && result.data?.success === false,
    label,
    `${result.res.status}${result.data?.message ? ` (${result.data.message})` : ''}`
  );
  return result;
}

function sensitiveKeys(value, at = 'root', found = []) {
  if (!value || typeof value !== 'object') return found;
  const dangerous = new Set([
    'password', 'passwordhash', 'token', 'accesstoken', 'refreshtoken',
    'secret', 'apikey', 'privatekey', 'credentials', 'authorization',
  ]);
  for (const [key, child] of Object.entries(value)) {
    const normalized = key.toLowerCase().replace(/[^a-z]/g, '');
    if (dangerous.has(normalized)) found.push(`${at}.${key}`);
    sensitiveKeys(child, `${at}.${key}`, found);
  }
  return found;
}

const ids = (list = []) => (list || []).map((item) => String(item.id || item._id)).sort();
const nullable = (value) => (value === undefined || value === null ? null : String(value));
const fingerprint = (payload) => JSON.stringify({
  title: payload?.tree?.title,
  people: ids(payload?.people),
  relationships: ids(payload?.relationships),
});

async function treePayload(token, treeId) {
  const result = await request(`/trees/${treeId}/export?format=kinmap`, { token });
  return { result, payload: result.contentType.includes('json') ? result.data : null };
}

async function createMember(token, treeId, name) {
  const result = await request('/members', {
    method: 'POST', token,
    body: { treeId, originalName: name }, expect: 201,
  });
  return result.data?.person;
}

async function main() {
  console.log(`KinMap production feature verification → ${BASE}\n`);

  const tinyBytes = Buffer.from(TINY_PNG_BASE64, 'base64');
  const validBytes = Buffer.from(VALID_PNG_BASE64, 'base64');
  check(tinyBytes.length < 16, 'tiny image fixture is below the 16-byte validation floor', `${tinyBytes.length} bytes`);
  check(
    validBytes.length >= 16 && validBytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    'valid PNG fixture has correct magic bytes and at least 16 bytes',
    `${validBytes.length} bytes`
  );

  const health = await request('/health');
  check(health.res.status === 200 && health.data?.databases?.neon === 'connected', 'API health reports Neon connected');
  const firebaseDisabled = health.data?.databases?.firebase === 'disabled';
  check(typeof health.data?.databases?.firebase === 'string', 'health reports Firebase state honestly');

  // --- Auth failures must never pretend a request succeeded -----------------
  const missingToken = await request('/auth/me');
  check(
    missingToken.res.status === 401 && missingToken.data?.message === 'Please log in to continue',
    'GET /auth/me without a token explains login is required',
    String(missingToken.data?.message)
  );
  const garbageToken = await request('/auth/me', { token: 'not-a-jwt' });
  check(
    garbageToken.res.status === 401 && garbageToken.data?.message === 'Invalid or expired authentication token',
    'GET /auth/me with garbage Bearer token is rejected honestly',
    String(garbageToken.data?.message)
  );
  if (firebaseDisabled) {
    const firebaseAuth = await request('/auth/firebase', {
      method: 'POST', body: { idToken: 'not-a-real-firebase-token' }, expect: 401,
    });
    check(
      firebaseAuth.res.status === 401 && firebaseAuth.data?.message === 'Firebase authentication is not configured',
      'POST /auth/firebase reports unconfigured Firebase',
      String(firebaseAuth.data?.message)
    );
  } else {
    skip('POST /auth/firebase unconfigured assertion', 'Firebase is configured on this API');
  }

  // --- Owner identity and profile/settings ----------------------------------
  const registered = await request('/auth/register', {
    method: 'POST',
    body: { name: 'Verify Owner', email: `${unique('verify')}@kinmap.test`, password: 'Verify123!' },
    expect: 201,
  });
  const token = registered.data?.token;
  const ownerId = registered.data?.user?.id || registered.data?.user?._id;
  check(Boolean(token && ownerId), 'register verification owner');
  if (!token || !ownerId) return;

  const settings = await request('/auth/settings', {
    method: 'PUT', token,
    body: { language: 'tamil', theme: 'midnight', settings: { emailNotifications: false } },
  });
  check(
    settings.res.status === 200 && settings.data?.success === true && settings.data.settings?.theme === 'midnight',
    'auth settings persist theme'
  );
  check(settings.data?.settings?.emailNotifications === false, 'auth settings persist preferences');
  const languageRow = await pgOne('SELECT language_preference FROM user_profiles WHERE user_id = $1', [ownerId]);
  check(languageRow?.language_preference === 'tamil', 'auth settings persist language preference');

  const profile = await request('/auth/me', {
    method: 'PUT', token,
    body: { name: 'Verified Owner', avatarUrl: `https://example.com/${STAMP}.png` },
  });
  check(
    profile.res.status === 200 && profile.data?.success === true && profile.data.user?.name === 'Verified Owner',
    'profile update'
  );
  check(Boolean(profile.data?.user?.avatar?.includes(STAMP)), 'profile avatar persisted');

  const beforeAvatar = (await request('/auth/me', { token })).data?.user?.avatar;
  const userPhotoAuditsBefore = await pgCount(
    'SELECT count(*)::int AS n FROM activity_logs WHERE user_id = $1 AND action = $2',
    [ownerId, 'user.photo_uploaded']
  );

  const tinyProfilePhoto = await request('/auth/photo', {
    method: 'POST', token, body: { dataUrl: TINY_IMAGE }, expect: 400,
  });
  check(
    tinyProfilePhoto.res.status === 400 && /too small/i.test(String(tinyProfilePhoto.data?.message || '')),
    'sub-16-byte profile image → 400 with "too small" message',
    String(tinyProfilePhoto.data?.message)
  );
  if (firebaseDisabled) {
    const validProfilePhoto = await request('/auth/photo', {
      method: 'POST', token, body: { dataUrl: VALID_IMAGE }, expect: 501,
    });
    check(
      validProfilePhoto.res.status === 501 && validProfilePhoto.data?.success === false
        && /Firebase Storage is not configured/i.test(String(validProfilePhoto.data?.message || '')),
      'valid profile image → honest 501 when Storage is disabled',
      String(validProfilePhoto.data?.message)
    );
    await wait(500);
    const afterAvatar = (await request('/auth/me', { token })).data?.user?.avatar;
    check(afterAvatar === beforeAvatar, '501 profile upload leaves avatar unchanged');
    const userPhotoAuditsAfter = await pgCount(
      'SELECT count(*)::int AS n FROM activity_logs WHERE user_id = $1 AND action = $2',
      [ownerId, 'user.photo_uploaded']
    );
    check(userPhotoAuditsAfter === userPhotoAuditsBefore, '501 profile upload writes no audit row');
  } else {
    skip('profile photo 501 assertions', 'Firebase Storage is configured on this API');
  }

  // --- Admin login and strict cross-tree reads -------------------------------
  const adminLogin = await request('/auth/login', {
    method: 'POST', body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }, expect: 200,
  });
  const adminToken = adminLogin.data?.token;
  check(Boolean(adminToken), 'main admin login');
  if (!adminToken) return;

  const adminLists = [
    ['/admin/trees', 'trees', 'admin cross-tree listing'],
    ['/admin/people', 'people', 'admin cross-tree people listing'],
    ['/admin/relationships', 'relationships', 'admin cross-tree relationship listing'],
    ['/admin/admins', 'admins', 'admin account listing'],
  ];
  for (const [path, key, label] of adminLists) {
    const result = await request(path, { token: adminToken });
    check(
      result.res.status === 200 && result.data?.success === true && Array.isArray(result.data[key]),
      `${label} (200 + array)`
    );
  }

  await expectDenied('normal user cannot read /admin/stats', '/admin/stats', { token });
  await expectDenied('normal user cannot read /admin/users', '/admin/users', { token });
  await expectDenied('normal user cannot read /admin/activity-logs', '/admin/activity-logs', { token });
  await expectDenied('normal user cannot read /admin/settings', '/admin/settings', { token });
  await expectDenied('normal user cannot read /admin/dictionary', '/admin/dictionary', { token });
  await expectDenied('normal user cannot read /admin/announcements', '/admin/announcements', { token });
  await expectDenied('normal user cannot read /admin/backups', '/admin/backups', { token });
  await expectDenied('normal user cannot post announcements', '/admin/announcements', {
    method: 'POST', token, body: { title: 'Denied', body: 'Denied' },
  });
  await expectDenied('normal user cannot create backups', '/admin/backups', {
    method: 'POST', token, body: { treeId: 'any-tree' },
  });
  await expectDenied('normal user cannot transfer ownership', '/admin/transfer-ownership', {
    method: 'PUT', token, body: { treeId: 'any-tree', newOwnerId: ownerId },
  });
  await expectDenied('normal user cannot create admins', '/admin/admins', {
    method: 'POST', token, body: { name: 'Nope', email: `nope-${STAMP}@kinmap.test`, permissions: [] },
  });
  const unauthAdmin = await request('/admin/stats');
  check(unauthAdmin.res.status === 401, 'admin endpoints require authentication', String(unauthAdmin.res.status));

  // --- Admin stats, users, audit log and settings ----------------------------
  const stats = await request('/admin/stats', { token: adminToken });
  const statKeys = ['trees', 'people', 'relationships', 'unknownPeople', 'publicTrees', 'privateTrees', 'admins', 'users'];
  check(
    stats.res.status === 200 && stats.data?.success === true
      && statKeys.every((key) => Number.isFinite(Number(stats.data.stats?.[key]))),
    'admin stats returns numeric counters for every dashboard key'
  );
  const users = await request(`/admin/users?q=${encodeURIComponent(`${unique('verify')}@kinmap.test`)}`, { token: adminToken });
  check(
    users.res.status === 200 && Array.isArray(users.data?.users)
      && users.data.users.some((user) => String(user.id) === String(ownerId))
      && sensitiveKeys(users.data.users).length === 0,
    'admin users list includes the new user without credential fields'
  );
  const registrationLogs = await request(`/admin/activity-logs?userId=${ownerId}&action=user.registered`, { token: adminToken });
  check(
    registrationLogs.res.status === 200 && Array.isArray(registrationLogs.data?.logs)
      && registrationLogs.data.logs.some((log) => log.action === 'user.registered'),
    'admin activity logs expose the registration audit entry'
  );

  const settingsBefore = await request('/admin/settings', { token: adminToken });
  check(settingsBefore.res.status === 200 && settingsBefore.data?.success === true
    && settingsBefore.data.settings && typeof settingsBefore.data.settings === 'object', 'admin settings GET');
  const settingsKey = `verifyFlag_${STAMP.replace(/-/g, '_')}`;
  const settingsPut = await request('/admin/settings', {
    method: 'PUT', token: adminToken, body: { settings: { [settingsKey]: true } },
  });
  check(settingsPut.res.status === 200 && settingsPut.data?.settings?.[settingsKey] === true, 'admin settings PUT');
  const settingsAfter = await request('/admin/settings', { token: adminToken });
  check(settingsAfter.data?.settings?.[settingsKey] === true, 'admin settings PUT persists');
  await waitForAudit('admin settings change is audited', 'settings.changed', { userId: await adminUserId() });
  // PUT replaces the whole settings object, so restore even an empty baseline.
  await request('/admin/settings', {
    method: 'PUT', token: adminToken,
    body: { settings: { ...(settingsBefore.data?.settings || {}) } },
  });

  // --- Admin user management + suspended-token honesty -----------------------
  const managed = await request('/auth/register', {
    method: 'POST',
    body: { name: 'Managed User', email: `${unique('managed')}@kinmap.test`, password: 'Managed123!' },
    expect: 201,
  });
  const managedId = managed.data?.user?.id || managed.data?.user?._id;
  const managedToken = managed.data?.token;
  check(Boolean(managedId && managedToken), 'register managed user');

  const suspendedUpdate = await request(`/admin/users/${managedId}`, {
    method: 'PUT', token: adminToken, body: { status: 'suspended' },
  });
  check(
    suspendedUpdate.res.status === 200 && suspendedUpdate.data?.success === true
      && suspendedUpdate.data.user?.status === 'suspended',
    'admin user update suspends account'
  );
  const suspendedMe = await request('/auth/me', { token: managedToken });
  check(
    suspendedMe.res.status === 401 && suspendedMe.data?.message === 'This account is suspended',
    'suspended user token → 401 "This account is suspended"',
    String(suspendedMe.data?.message)
  );
  await waitForAudit('admin user update is audited', 'user.updated', { userId: await adminUserId() });

  const transferUser = await request('/auth/register', {
    method: 'POST',
    body: { name: 'Transfer Owner', email: `${unique('transfer')}@kinmap.test`, password: 'Transfer123!' },
    expect: 201,
  });
  const transferUserId = transferUser.data?.user?.id || transferUser.data?.user?._id;
  check(Boolean(transferUserId), 'register new-owner candidate');

  // --- Admin CRUD ------------------------------------------------------------
  const adminEmail = `${unique('admin')}@kinmap.test`;
  const createdAdmin = await request('/admin/admins', {
    method: 'POST', token: adminToken, expect: 201,
    body: { name: 'Verify Admin', email: adminEmail, password: 'AdminVerify123!', permissions: ['audit.view'] },
  });
  const createdAdminId = createdAdmin.data?.admin?.id;
  check(createdAdmin.res.status === 201 && Boolean(createdAdminId) && createdAdmin.data.admin?.role === 'admin', 'admin CRUD: create admin');
  check(typeof createdAdmin.data?.temporaryPassword === 'undefined', 'supplied admin password is not echoed back');
  const adminsAfterCreate = await request('/admin/admins', { token: adminToken });
  // The listing exposes the admins-row id, while create/update/delete use the
  // user id, so match on the unique email instead of assuming the ids are equal.
  check(adminsAfterCreate.data?.admins?.some((admin) => admin.email === adminEmail), 'admin CRUD: created admin appears in listing');
  const adminPerms = await request(`/admin/admins/${createdAdminId}/permissions`, {
    method: 'PUT', token: adminToken,
    body: { permissions: ['audit.view', 'settings.manage'], status: 'active' },
  });
  check(
    adminPerms.res.status === 200 && adminPerms.data?.success === true && adminPerms.data?.admin?.role === 'admin',
    'admin CRUD: permission update responds with the admin'
  );
  const adminsAfterUpdate = await request('/admin/admins', { token: adminToken });
  const updatedAdmin = adminsAfterUpdate.data?.admins?.find((admin) => admin.email === adminEmail);
  check(
    ['audit.view', 'settings.manage'].every((permission) => updatedAdmin?.permissions?.includes(permission)),
    'admin CRUD: permission update persists'
  );
  const adminDeleted = await request(`/admin/admins/${createdAdminId}`, { method: 'DELETE', token: adminToken });
  check(adminDeleted.res.status === 200 && adminDeleted.data?.success === true, 'admin CRUD: admin removed');
  const adminsAfterDelete = await request('/admin/admins', { token: adminToken });
  check(!adminsAfterDelete.data?.admins?.some((admin) => admin.email === adminEmail), 'admin CRUD: removed admin no longer listed');
  for (const action of ['admin.added', 'permission.changed', 'admin.removed']) {
    await waitForAudit(`admin CRUD audit: ${action}`, action, { userId: await adminUserId() });
  }

  const managedDelete = await request(`/admin/users/${managedId}`, { method: 'DELETE', token: adminToken });
  check(managedDelete.res.status === 200 && managedDelete.data?.success === true, 'admin user delete');
  await waitForAudit('admin user delete is audited', 'user.deleted', { userId: await adminUserId() });

  async function adminUserId() {
    if (!adminLogin.data?.user?.id) {
      const me = await request('/auth/me', { token: adminToken });
      return me.data?.user?.id || me.data?.user?._id;
    }
    return adminLogin.data.user.id;
  }

  // --- Dictionary list / update / delete ------------------------------------
  const termKey = unique('verify_term');
  const createdTerm = await request('/admin/dictionary', {
    method: 'POST', token: adminToken, expect: 201,
    body: { key: termKey, english: 'Verifier', tamil: 'சோதிப்பவர்', tanglish: 'verifier' },
  });
  check(createdTerm.res.status === 201 && createdTerm.data?.term?.approved === false, 'dictionary term starts pending');
  const termId = createdTerm.data?.term?.id;
  const pending = await request('/admin/dictionary/pending', { token: adminToken });
  check(pending.data?.terms?.some((term) => String(term.id) === String(termId)), 'dictionary pending queue');
  const approved = await request(`/admin/dictionary/${termId}/approve`, { method: 'POST', token: adminToken });
  check(approved.res.status === 200 && approved.data?.term?.approved === true, 'dictionary approve');
  const dictionaryList = await request('/admin/dictionary', { token: adminToken });
  check(dictionaryList.res.status === 200 && dictionaryList.data?.terms?.some((term) => String(term.id) === String(termId)), 'dictionary list includes managed term');
  const termUpdated = await request(`/admin/dictionary/${termId}`, {
    method: 'PUT', token: adminToken,
    body: { english: 'Production Verifier', tamil: 'உற்பத்தி சோதிப்பவர்', tanglish: 'production verifier' },
  });
  check(termUpdated.res.status === 200 && termUpdated.data?.term?.english === 'Production Verifier', 'dictionary update');
  const termDeleted = await request(`/admin/dictionary/${termId}`, { method: 'DELETE', token: adminToken });
  check(termDeleted.res.status === 200 && termDeleted.data?.success === true, 'dictionary delete');
  const dictionaryAfterDelete = await request('/admin/dictionary', { token: adminToken });
  check(!dictionaryAfterDelete.data?.terms?.some((term) => String(term.id) === String(termId)), 'dictionary delete removes term');

  // rejectTerm deletes the row, so it needs its own term after list/update/delete.
  const rejectKey = unique('verify_reject');
  const rejectTerm = await request('/admin/dictionary', {
    method: 'POST', token: adminToken, expect: 201,
    body: { key: rejectKey, english: 'Reject Me', tamil: 'என்னை நிராகரி', tanglish: 'enmai nirakari' },
  });
  const rejected = await request(`/admin/dictionary/${rejectTerm.data?.term?.id}/reject`, {
    method: 'POST', token: adminToken,
  });
  check(rejected.res.status === 200 && rejected.data?.success === true, 'dictionary reject');
  const dictionaryAfterReject = await request('/admin/dictionary', { token: adminToken });
  check(!dictionaryAfterReject.data?.terms?.some((term) => String(term.id) === String(rejectTerm.data?.term?.id)), 'dictionary reject removes pending term');

  for (const action of ['dictionary.created', 'dictionary.approved', 'dictionary.rejected', 'dictionary.updated', 'dictionary.deleted']) {
    await waitForAudit(`dictionary audit: ${action}`, action, { userId: await adminUserId() });
  }

  // --- Trees, relationships, photos and imports -------------------------------
  const treeRes = await request('/trees', {
    method: 'POST', token, body: { title: `Verify Tree ${STAMP}` }, expect: 201,
  });
  const tree = treeRes.data?.tree;
  check(treeRes.res.status === 201 && Boolean(tree?.id), 'tree created');
  if (!tree?.id) return;
  const treeId = tree.id;
  const treeRead = await request(`/trees/${treeId}`, { token });
  check(Array.isArray(treeRead.data?.tree?.permissions), 'tree response includes caller tree-scoped grants');

  // Parent reuse: no additional placeholder parents when explicit ids are supplied.
  const father = await createMember(token, treeId, `Verify Father ${STAMP}`);
  const mother = await createMember(token, treeId, `Verify Mother ${STAMP}`);
  check(Boolean(father?.id && mother?.id), 'explicit parent people created');
  const childOne = await request('/members', {
    method: 'POST', token, expect: 201,
    body: { treeId, originalName: `Verify Child One ${STAMP}`, fatherId: father.id, motherId: mother.id },
  });
  check(
    childOne.data?.createdParents?.length === 0
      && childOne.data?.relationships?.some((rel) => String(rel.personA) === String(father.id) && rel.parentRole === 'father')
      && childOne.data?.relationships?.some((rel) => String(rel.personA) === String(mother.id) && rel.parentRole === 'mother'),
    'parent reuse keeps the supplied father/mother IDs (no duplicate parent nodes)'
  );
  const peopleAfterFirstChild = await request(`/trees/${treeId}/people`, { token });
  const childTwo = await request('/members', {
    method: 'POST', token, expect: 201,
    body: { treeId, originalName: `Verify Child Two ${STAMP}`, fatherId: father.id, motherId: mother.id },
  });
  const peopleAfterSecondChild = await request(`/trees/${treeId}/people`, { token });
  check(
    childTwo.data?.createdParents?.length === 0
      && peopleAfterSecondChild.data?.people?.length === (peopleAfterFirstChild.data?.people?.length || 0) + 1,
    'second child reuses both parent IDs and adds exactly one person'
  );

  // Relationship aliases: canonical, sourcePerson/targetPerson and personA/personB.
  const aliasPairs = [
    { label: 'canonical source/target', body: { source: father.id, target: mother.id, relationType: 'sibling' } },
    { label: 'sourcePerson/targetPerson aliases', body: { sourcePerson: father.id, targetPerson: mother.id, relationType: 'other' } },
    { label: 'personA/personB aliases', body: { personA: father.id, personB: mother.id, relationType: 'cousin' } },
  ];
  const aliasIds = [];
  for (const pair of aliasPairs) {
    const rel = await request('/relationships', {
      method: 'POST', token, expect: 201,
      body: { treeId, ...pair.body },
    });
    const relationship = rel.data?.relationship;
    check(
      rel.res.status === 201 && Boolean(relationship?.id)
        && String(relationship.personA) === String(father.id)
        && String(relationship.personB) === String(mother.id),
      `relationship ${pair.label}`
    );
    if (relationship?.id) aliasIds.push(String(relationship.id));
  }
  check(new Set(aliasIds).size === aliasPairs.length, 'relationship aliases create distinct relationship rows');

  // Duplicate prevention: 201 then 409, including spouse with null parentRole.
  const spouse = await request('/relationships', {
    method: 'POST', token, expect: 201,
    body: { treeId, source: father.id, target: mother.id, relationType: 'spouse', parentRole: null },
  });
  const spouseDuplicate = await request('/relationships', {
    method: 'POST', token, expect: 409,
    body: { treeId, source: father.id, target: mother.id, relationType: 'spouse', parentRole: null },
  });
  check(
    spouse.res.status === 201 && spouseDuplicate.res.status === 409
      && spouseDuplicate.data?.success === false && /already exists/i.test(String(spouseDuplicate.data?.message || '')),
    'duplicate spouse relationship (null parentRole) → 201 then 409'
  );
  // Fresh child has no father edge yet, so the first insert is genuinely new.
  const duplicateParentChild = await createMember(token, treeId, `Duplicate Parent Child ${STAMP}`);
  const parentRel = await request('/relationships', {
    method: 'POST', token, expect: 201,
    body: { treeId, source: father.id, target: duplicateParentChild.id, relationType: 'father', parentRole: 'father' },
  });
  const parentDuplicate = await request('/relationships', {
    method: 'POST', token, expect: 409,
    body: { treeId, source: father.id, target: duplicateParentChild.id, relationType: 'father', parentRole: 'father' },
  });
  check(parentRel.res.status === 201 && parentDuplicate.res.status === 409, 'duplicate parent relationship → 201 then 409');
  const relationshipCountBeforeDup = await pgCount('SELECT count(*)::int AS n FROM relationships WHERE tree_id = $1', [treeId]);
  await request('/relationships', {
    method: 'POST', token,
    body: { treeId, source: father.id, target: duplicateParentChild.id, relationType: 'father', parentRole: 'father' },
  });
  const relationshipCountAfterDup = await pgCount('SELECT count(*)::int AS n FROM relationships WHERE tree_id = $1', [treeId]);
  check(relationshipCountAfterDup === relationshipCountBeforeDup, '409 duplicate never inserts a second relationship row');

  const otherTree = (await request('/trees', {
    method: 'POST', token, body: { title: `Verify Linked Tree ${STAMP}` }, expect: 201,
  })).data?.tree;
  const otherPerson = await createMember(token, otherTree.id, `Other Tree Person ${STAMP}`);
  const crossTree = await request('/relationships', {
    method: 'POST', token, expect: 400,
    body: { treeId, source: father.id, target: otherPerson.id, relationType: 'sibling' },
  });
  check(
    crossTree.res.status === 400 && /must belong to this tree/i.test(String(crossTree.data?.message || '')),
    'cross-tree relationship → 400',
    String(crossTree.data?.message)
  );

  // Autosave PUT /trees/:id relationships path. sourcePerson/targetPerson are
  // covered by POST /relationships above; the bulk path supports source/target
  // and personA/personB, so exercise both of those here.
  const autosaveTree = (await request('/trees', {
    method: 'POST', token, body: { title: `Verify Autosave ${STAMP}` }, expect: 201,
  })).data?.tree;
  const autoA = await createMember(token, autosaveTree.id, `Autosave A ${STAMP}`);
  const autoB = await createMember(token, autosaveTree.id, `Autosave B ${STAMP}`);
  const autosave = await request(`/trees/${autosaveTree.id}`, {
    method: 'PUT', token,
    body: {
      relationships: [
        { source: autoA.id, target: autoB.id, relationType: 'sibling' },
        { personA: autoA.id, personB: autoB.id, relationType: 'cousin' },
        { source: autoA.id, target: autoB.id, relationType: 'spouse', parentRole: null },
      ],
    },
  });
  const autosaveRelationships = autosave.data?.tree?.relationships || [];
  check(
    autosave.res.status === 200 && autosaveRelationships.length === 3
      && autosaveRelationships.every((rel) => String(rel.personA) === String(autoA.id) && String(rel.personB) === String(autoB.id)),
    'autosave PUT relationships path accepts and normalizes source/target and personA/personB'
  );
  const autosaveDuplicate = await request(`/trees/${autosaveTree.id}`, {
    method: 'PUT', token,
    body: { people: [
      { id: autoA.id, originalName: `Autosave A ${STAMP}` },
      { id: autoA.id, originalName: `Autosave A ${STAMP}` },
    ] },
  });
  check(
    autosaveDuplicate.res.status === 409 && /duplicate person ids/i.test(String(autosaveDuplicate.data?.message || '')),
    'duplicate person ids in PUT /trees/:id → 409',
    String(autosaveDuplicate.data?.message)
  );
  const autosavePeopleAfter = await request(`/trees/${autosaveTree.id}/people`, { token });
  check(autosavePeopleAfter.data?.people?.length === 2, '409 autosave leaves people untouched');

  // --- Member photo routes ---------------------------------------------------
  const photoTarget = father;
  const memberPhotoAuditBefore = await pgCount(
    'SELECT count(*)::int AS n FROM activity_logs WHERE tree_id = $1 AND action IN ($2, $3)',
    [treeId, 'person.photo_uploaded', 'person.photo_removed']
  );
  const treePhotoRowBefore = await pgOne('SELECT count(*)::int AS n FROM people WHERE tree_id = $1 AND photo_url IS NOT NULL', [treeId]);

  const treePhotoInvalid = await request('/members/photo', {
    method: 'POST', token, body: { treeId, dataUrl: TINY_IMAGE }, expect: 400,
  });
  check(/too small/i.test(String(treePhotoInvalid.data?.message || '')), 'POST /members/photo sub-16-byte image → 400');
  const memberPhotoInvalid = await request(`/members/${photoTarget.id}/photo`, {
    method: 'POST', token, body: { dataUrl: TINY_IMAGE }, expect: 400,
  });
  check(/too small/i.test(String(memberPhotoInvalid.data?.message || '')), 'POST /members/:id/photo sub-16-byte image → 400');
  const deletePhotoInvalid = await request('/members/not-a-real-person-id/photo', {
    method: 'DELETE', token, expect: 404,
  });
  check(
    [400, 404].includes(deletePhotoInvalid.res.status) && deletePhotoInvalid.data?.success === false,
    'DELETE /members/:id/photo invalid target rejected honestly (400 validation / 404 not found)',
    `${deletePhotoInvalid.res.status} ${String(deletePhotoInvalid.data?.message || '')}`
  );

  if (firebaseDisabled) {
    const treePhotoValid = await request('/members/photo', {
      method: 'POST', token, body: { treeId, dataUrl: VALID_IMAGE }, expect: 501,
    });
    check(
      treePhotoValid.data?.success === false
        && /Firebase Storage is not configured/i.test(String(treePhotoValid.data?.message || '')),
      'POST /members/photo valid image → honest 501 when Storage disabled'
    );
    const memberPhotoValid = await request(`/members/${photoTarget.id}/photo`, {
      method: 'POST', token, body: { dataUrl: VALID_IMAGE }, expect: 501,
    });
    check(
      memberPhotoValid.data?.success === false
        && /Firebase Storage is not configured/i.test(String(memberPhotoValid.data?.message || '')),
      'POST /members/:id/photo valid image → honest 501 when Storage disabled'
    );
    const deletePhotoValid = await request(`/members/${photoTarget.id}/photo`, {
      method: 'DELETE', token, expect: 501,
    });
    check(
      deletePhotoValid.data?.success === false
        && /Firebase Storage is not configured/i.test(String(deletePhotoValid.data?.message || '')),
      'DELETE /members/:id/photo → honest 501 when Storage disabled'
    );
    await wait(500);
    const personAfter = await pgOne('SELECT photo_url FROM people WHERE id = $1', [photoTarget.id]);
    check(!personAfter?.photo_url, 'photo route 501s leave person.photo unchanged');
    const treePhotoRowAfter = await pgOne('SELECT count(*)::int AS n FROM people WHERE tree_id = $1 AND photo_url IS NOT NULL', [treeId]);
    check(Number(treePhotoRowAfter?.n) === Number(treePhotoRowBefore?.n), 'photo route 501s add no photos to the tree');
    const memberPhotoAuditsAfter = await pgCount(
      'SELECT count(*)::int AS n FROM activity_logs WHERE tree_id = $1 AND action IN ($2, $3)',
      [treeId, 'person.photo_uploaded', 'person.photo_removed']
    );
    check(memberPhotoAuditsAfter === memberPhotoAuditBefore, 'photo route 501s write no photo audit rows');
  } else {
    skip('member photo 501 assertions', 'Firebase Storage is configured on this API');
  }

  // --- Notification delivery honesty ----------------------------------------
  const observer = await request('/auth/register', {
    method: 'POST',
    body: { name: 'Notify Observer', email: `${unique('notify')}@kinmap.test`, password: 'Notify123!' },
    expect: 201,
  });
  const observerId = observer.data?.user?.id || observer.data?.user?._id;
  const observerToken = observer.data?.token;
  check(Boolean(observerId && observerToken), 'register notification observer');

  const notifyTree = (await request('/trees', {
    method: 'POST', token, body: { title: `Verify Notifications ${STAMP}` }, expect: 201,
  })).data?.tree;
  const invite = await request(`/invites/tree/${notifyTree.id}`, {
    method: 'POST', token, expect: 201,
    body: { email: `${unique('notify')}@kinmap.test`, role: 'viewer' },
  });
  const inviteToken = String(invite.data?.inviteUrl || '').split('/invite/')[1];
  check(Boolean(inviteToken), 'notification observer invitation created');
  if (inviteToken) {
    await request(`/invites/accept/${inviteToken}`, { method: 'POST', token: observerToken });
    const deliveryWindowStart = new Date();
    await createMember(token, notifyTree.id, `Notify Person One ${STAMP}`);
    const skipped = await waitForRow(
      'notification skipped row for recipient without a device token',
      `SELECT status, reason FROM notification_deliveries
        WHERE user_id = $1 AND created_at >= $2 AND event_type = $3
        ORDER BY created_at DESC LIMIT 1`,
      [observerId, deliveryWindowStart, 'person.created'],
      (row) => row.status === 'skipped' && /no-device-token/.test(String(row.reason || ''))
    );
    if (skipped) check(skipped.status === 'skipped' && /no-device-token/.test(String(skipped.reason)), 'no FCM token → skipped/no-device-token');

    if (firebaseDisabled) {
      const fcm = await request('/auth/fcm-token', {
        method: 'POST', token: observerToken, body: { token: `device-${STAMP}` }, expect: 200,
      });
      check(fcm.data?.success === true && fcm.data?.tokenCount >= 1, 'observer FCM token registered');
      await createMember(token, notifyTree.id, `Notify Person Two ${STAMP}`);
      const failed = await waitForRow(
        'notification failed row after FCM token registration',
        `SELECT status, reason FROM notification_deliveries
          WHERE user_id = $1 AND created_at >= $2 AND event_type = $3
          ORDER BY created_at DESC LIMIT 1`,
        [observerId, deliveryWindowStart, 'person.created'],
        (row) => row.status === 'failed' && /FCM not configured/i.test(String(row.reason || ''))
      );
      if (failed) check(failed.status === 'failed' && /FCM not configured/i.test(String(failed.reason)), 'FCM token + disabled Firebase → failed/FCM not configured');
      const sentCount = await pgCount(
        "SELECT count(*)::int AS n FROM notification_deliveries WHERE user_id = $1 AND created_at >= $2 AND status = 'sent'",
        [observerId, deliveryWindowStart]
      );
      check(sentCount === 0, 'notification_deliveries never records status=sent while Firebase is disabled');
    } else {
      skip('FCM-unconfigured notification assertions', 'Firebase is configured on this API');
    }
  }

  // --- Independent imports ---------------------------------------------------
  const exportBefore = await treePayload(token, treeId);
  const exportPayload = exportBefore.payload;
  check(
    exportBefore.result.res.status === 200 && exportPayload?.format === 'kinmap' && exportPayload?.schemaVersion === 1,
    'export payload uses the kinmap v1 contract'
  );
  const leakedKeys = sensitiveKeys(exportPayload);
  check(
    leakedKeys.length === 0,
    'export payload contains no passwordHash/token or other credential fields',
    leakedKeys.join(', ')
  );
  const sourceFingerprint = fingerprint(exportPayload);
  // A first-generation tree has no sourceTreeId; importers preserve that null
  // rather than rewriting it to the source tree id.
  const expectedSourceTreeId = nullable(exportPayload?.tree?.sourceTreeId);
  const importTitles = [`${unique('import-a')}`, `${unique('import-b')}`];
  const importedTreeIds = [];
  const importFilenames = [];
  for (const [index, title] of importTitles.entries()) {
    const filename = `${unique(`independent-${index}`)}.kinmap`;
    importFilenames.push(filename);
    const imported = await request('/trees/import', {
      method: 'POST', token, expect: 201,
      body: { title, filename, payload: exportPayload },
    });
    const importedTree = imported.data?.tree;
    check(Boolean(importedTree?.id), `independent import ${index + 1} creates a tree`);
    if (importedTree?.id) importedTreeIds.push(String(importedTree.id));
  }
  check(importedTreeIds.length === 2 && new Set(importedTreeIds).size === 2, 'same payload imported twice → two distinct tree ids');
  check(importedTreeIds.every((id) => id !== String(treeId)), 'imports never reuse the source tree id');

  const sourceAfter = await treePayload(token, treeId);
  check(fingerprint(sourceAfter.payload) === sourceFingerprint, 'source tree is unchanged by independent imports');
  const sourcePeople = ids(sourceAfter.payload?.people);
  for (const [index, importedId] of importedTreeIds.entries()) {
    const importedPeople = await request(`/trees/${importedId}/people`, { token });
    const overlap = ids(importedPeople.data?.people).filter((id) => sourcePeople.includes(id));
    check(overlap.length === 0, `import ${index + 1} people IDs are disjoint from the source`, overlap.join(', '));
    const importedTree = await request(`/trees/${importedId}`, { token });
    check(
      nullable(importedTree.data?.tree?.sourceTreeId) === expectedSourceTreeId,
      `import ${index + 1} carries sourceTreeId metadata`,
      nullable(importedTree.data?.tree?.sourceTreeId) ?? 'null'
    );
  }

  const importHistory = await request('/admin/import-history?limit=100', { token: adminToken });
  const matchingImports = (importHistory.data?.history || []).filter((row) => importFilenames.includes(row.filename));
  check(
    importHistory.res.status === 200 && matchingImports.length === 2,
    'admin import history has exactly two rows for the two imports',
    `${matchingImports.length} rows`
  );
  check(
    matchingImports.length === 2 && matchingImports.every((row) => nullable(row.sourceTreeId) === expectedSourceTreeId
      && nullable(row.summary?.sourceTreeId) === expectedSourceTreeId),
    'both import-history rows record sourceTreeId'
  );

  // --- Announcements and backups --------------------------------------------
  const announcementTitle = `Verify Announcement ${STAMP}`;
  const announcement = await request('/admin/announcements', {
    method: 'POST', token: adminToken, expect: 201,
    body: { title: announcementTitle, body: 'Production verification announcement.', audience: { roles: ['user'] } },
  });
  check(announcement.res.status === 201 && Boolean(announcement.data?.announcement?.id), 'POST /admin/announcements');
  const announcements = await request('/admin/announcements', { token: adminToken });
  check(announcements.res.status === 200 && announcements.data?.announcements?.some((item) => item.id === announcement.data?.announcement?.id), 'GET /admin/announcements');
  await waitForAudit('announcement creation is audited', 'announcement.created', { userId: await adminUserId() });

  const backup = await request('/admin/backups', {
    method: 'POST', token: adminToken, body: { treeId }, expect: 201,
  });
  check(
    backup.res.status === 201 && backup.data?.job?.status === 'completed' && Boolean(backup.data.job.archiveId),
    'POST /admin/backups completes with an archive id'
  );
  const backups = await request(`/admin/backups?treeId=${treeId}`, { token: adminToken });
  check(backups.res.status === 200 && backups.data?.jobs?.some((job) => job.id === backup.data?.job?.id), 'GET /admin/backups lists the new job');
  const archive = await request(`/admin/backups/${treeId}/archive`, { token: adminToken });
  check(archive.res.status === 200 && archive.data?.source === 'archive' && Boolean(archive.data.archive), 'GET /admin/backups/:treeId/archive');
  const unknownBackup = await request('/admin/backups', {
    method: 'POST', token: adminToken, body: { treeId: `missing-tree-${STAMP}` }, expect: 404,
  });
  check(/tree not found/i.test(String(unknownBackup.data?.message || '')), 'backup for unknown tree → 404');
  await waitForAudit('backup.created audit row', 'backup.created', { userId: await adminUserId(), treeId });
  await expectDenied('normal user cannot read the backup archive', `/admin/backups/${treeId}/archive`, { token });

  // --- Ownership transfer ----------------------------------------------------
  const transferTree = (await request('/trees', {
    method: 'POST', token, body: { title: `Verify Transfer ${STAMP}` }, expect: 201,
  })).data?.tree;
  const transfer = await request('/admin/transfer-ownership', {
    method: 'PUT', token: adminToken, expect: 200,
    body: { treeId: transferTree.id, newOwnerId: transferUserId },
  });
  const transferredOwner = await pgOne('SELECT owner_id FROM family_trees WHERE id = $1', [transferTree.id]);
  check(
    transfer.res.status === 200 && nullable(transferredOwner?.owner_id) === nullable(transferUserId),
    'admin transfer-ownership updates the authoritative tree owner',
    nullable(transferredOwner?.owner_id) ?? 'null'
  );
  await waitForAudit('ownership transfer is audited', 'tree.ownership_transferred', {
    userId: await adminUserId(), treeId: transferTree.id,
  });

  // --- Existing export/share/PNG checks --------------------------------------
  const png = await request(`/trees/${treeId}/export/png`, { token, expect: 200 });
  check(png.res.status === 200 && png.contentType.includes('image/png') && png.data?.byteLength > 1000, 'server PNG export');

  const shared = await request(`/trees/share/${treeId}`, {
    method: 'POST', token,
    body: { visibility: 'public', settings: { allowDownload: true } },
  });
  const slug = shared.data?.tree?.publicSlug || String(shared.data?.url || '').split('/').pop();
  check(Boolean(slug && slug !== 'undefined'), 'public share slug');
  if (slug && slug !== 'undefined') {
    const pdf = await request(`/public/trees/${slug}/export/pdf`);
    check(pdf.res.status === 200 && pdf.contentType.includes('application/pdf') && pdf.data?.byteLength > 1000, 'public PDF export');
  }

  const exportHistory = await request('/admin/export-history?limit=100', { token: adminToken });
  check(exportHistory.res.status === 200 && exportHistory.data?.history?.length > 0, 'admin export history records exports');

  const unlinked = await request(`/relationships/find?personA=${father.id}&personB=${otherPerson.id}`, { token, expect: 403 });
  check(
    unlinked.res.status === 403 && unlinked.data?.message === 'These family trees are not linked. Link them before searching across trees.',
    'cross-tree search requires an explicit link'
  );
  const linked = await request(`/trees/${treeId}/links`, {
    method: 'POST', token, body: { treeId: otherTree.id }, expect: 201,
  });
  check(linked.res.status === 201 && linked.data?.link, 'cross-tree link created');
  const linkedSearch = await request(`/relationships/find?personA=${father.id}&personB=${otherPerson.id}`, { token });
  check(linkedSearch.res.status === 200 && linkedSearch.data?.result, 'linked cross-tree search succeeds');
  await request(`/trees/${treeId}/links/${otherTree.id}`, { method: 'DELETE', token });

  // --- Cleanup (admin can delete the transferred tree) -----------------------
  for (const [id, cleanupToken] of [
    [treeId, token], [otherTree.id, token], [autosaveTree.id, token], [notifyTree.id, token],
    ...importedTreeIds.map((id) => [id, token]), [transferTree.id, adminToken],
  ]) {
    await request(`/trees/${id}`, { method: 'DELETE', token: cleanupToken });
  }
}

main()
  .catch((error) => {
    failures += 1;
    console.error(`VERIFY_FAILED ${error.stack || error.message}`);
  })
  .finally(async () => {
    await pg.end().catch(() => {});
    console.log(`\n${failures === 0 ? '✅ All feature-verification checks passed.' : `❌ ${failures} feature-verification check(s) failed.`}`);
    process.exitCode = failures ? 1 : 0;
  });
