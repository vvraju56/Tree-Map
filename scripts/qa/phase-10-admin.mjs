/**
 * QA phase 10 — real admin accounts, audit rows and cross-tree dashboards.
 *
 * Runs against the live API and authoritative Neon. The main administrator is
 * only used as the actor; all trees and collaborator accounts are unique to
 * this run and removed in `finally`.
 */
import { createRequire } from 'node:module';
import {
  api, check, info, finish, close, wait, unique, STAMP,
  registerUser, createTree, deleteTree, addMember,
  pg, pgOne, pgAll, pgCount, ADMIN_EMAIL, ADMIN_PASSWORD,
} from './lib.mjs';

const requireBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
const bcrypt = requireBackend('bcryptjs');

const RUN_STARTED_AT = new Date(Date.now() - 2000);
const state = {
  adminToken: null,
  adminId: null,
  owner: null,
  trees: [], // { id, token }
  userIds: [], // ordinary accounts created by this run
  adminUserIds: [], // admin accounts created by this run
  announcementTitle: null,
  settingsSnapshot: null,
};

const short = (value, length = 200) => String(value ?? '').slice(0, length);
const idOf = (value) => String((value && typeof value === 'object') ? (value.id || value._id || '') : (value || ''));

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

async function auditExists(action, { userId, treeId, since = RUN_STARTED_AT } = {}) {
  const conditions = ['action = $1'];
  const values = [action];
  if (userId) { values.push(String(userId)); conditions.push(`user_id = $${values.length}`); }
  if (treeId) { values.push(String(treeId)); conditions.push(`tree_id = $${values.length}`); }
  if (since) { values.push(since); conditions.push(`created_at >= $${values.length}`); }
  const row = await pgOne(`SELECT id FROM activity_logs WHERE ${conditions.join(' AND ')} LIMIT 1`, values);
  return Boolean(row);
}

async function waitForAudit(action, options = {}, timeout = 3500) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await auditExists(action, options)) return true;
    await wait(100);
  }
  return false;
}

async function cleanup() {
  if (state.settingsSnapshot && state.adminToken) {
    try {
      await api('/admin/settings', {
        method: 'PUT', token: state.adminToken, body: { settings: state.settingsSnapshot },
      });
    } catch { /* best effort restore */ }
  }
  for (const { id, token } of state.trees) {
    try { await deleteTree(token, id); } catch { /* tree may already be gone */ }
  }
  if (state.announcementTitle) {
    try {
      await pg.query('DELETE FROM announcements WHERE title = $1', [state.announcementTitle]);
    } catch { /* announcement cleanup is best effort */ }
  }
  if (state.adminToken) {
    for (const adminId of [...new Set(state.adminUserIds)]) {
      try { await api(`/admin/admins/${adminId}`, { method: 'DELETE', token: state.adminToken }); } catch { /* already removed */ }
    }
  }
  for (const userId of [...new Set(state.userIds)]) {
    try { await pg.query('DELETE FROM users WHERE id = $1', [userId]); } catch { /* already removed */ }
  }
}

async function main() {
  console.log(`QA phase 10 → ${process.env.API_BASE || 'http://localhost:5000/api'}\n`);

  // --- ADMIN-001/002 ---------------------------------------------------------
  const adminLogin = await api('/auth/login', {
    method: 'POST', body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  const adminToken = adminLogin.data?.token;
  state.adminToken = adminToken;
  let adminId = idOf(adminLogin.data?.user);
  if (!adminId) {
    const me = await api('/auth/me', { token: adminToken });
    adminId = idOf(me.data?.user);
  }
  state.adminId = adminId;
  const adminMe = adminToken ? await api('/auth/me', { token: adminToken }) : { status: 0, data: null };
  check('ADMIN-001', 'main admin logs in and /auth/me reports main_admin role',
    adminLogin.status === 200 && Boolean(adminToken) && adminMe.status === 200
      && adminMe.data?.user?.role === 'main_admin' && Boolean(adminId),
    {
      expected: 'HTTP 200 login + HTTP 200 /auth/me with role=main_admin and an id',
      actual: JSON.stringify({ login: adminLogin.status, me: adminMe.status, role: adminMe.data?.user?.role, adminId: Boolean(adminId) }),
      evidence: `email=${ADMIN_EMAIL}; id hash=${adminId ? 'present' : 'missing'}`,
    });

  const user = await registerUser('qa10-owner');
  state.owner = user;
  state.userIds.push(user.user.id);
  const [normalStats, normalUsers, normalSettings, unauthStats] = await Promise.all([
    api('/admin/stats', { token: user.token }),
    api('/admin/users', { token: user.token }),
    api('/admin/settings', { token: user.token }),
    api('/admin/stats'),
  ]);
  check('ADMIN-002', 'normal user admin routes are 403 and unauthenticated is 401',
    [normalStats, normalUsers, normalSettings].every((result) => result.status === 403)
      && unauthStats.status === 401,
    {
      expected: '403 for /admin/stats, /admin/users, /admin/settings as user; 401 with no token',
      actual: JSON.stringify({
        userStats: normalStats.status, userUsers: normalUsers.status,
        userSettings: normalSettings.status, anonymous: unauthStats.status,
      }),
    });

  // --- ADMIN-003/004/005/006: admin account lifecycle -----------------------
  const adminPassword = `QaAdmin${STAMP}!`;
  const limitedEmail = `qa10-limited-${STAMP}@example.com`;
  const createdAdmin = await api('/admin/admins', {
    method: 'POST', token: adminToken,
    body: { name: `QA10 Limited ${STAMP}`, email: limitedEmail, password: adminPassword, permissions: ['audit.view'] },
  });
  const limitedId = idOf(createdAdmin.data?.admin);
  state.adminUserIds.push(limitedId);
  const adminUserRow = limitedId ? await pgOne(
    'SELECT password_hash, role, status FROM users WHERE id = $1', [limitedId]
  ) : null;
  const limitedAdminRow = limitedId ? await pgOne(
    'SELECT permissions::text AS permissions, status FROM admins WHERE user_id = $1', [limitedId]
  ) : null;
  const hashMatches = Boolean(adminUserRow?.password_hash
    && bcrypt.compareSync(adminPassword, adminUserRow.password_hash));
  const adminsAfterCreate = await api('/admin/admins', { token: adminToken });
  const createdPayload = JSON.stringify(createdAdmin.data || {});
  const adminPlaintextLeaked = createdPayload.includes(adminPassword)
    || JSON.stringify(adminsAfterCreate.data || {}).includes(adminPassword);
  check('ADMIN-003', 'create admin stores a password hash, limited grants, and never echoes plaintext',
    createdAdmin.status === 201 && Boolean(limitedId)
      && createdAdmin.data?.admin?.role === 'admin'
      && limitedAdminRow?.status === 'active'
      && (limitedAdminRow?.permissions || '').includes('audit.view')
      && adminUserRow?.role === 'admin' && hashMatches && !adminPlaintextLeaked
      && typeof createdAdmin.data?.temporaryPassword === 'undefined',
    {
      expected: '201, bcrypt hash verifying the supplied password, ["audit.view"] grant, no plaintext in any response',
      actual: JSON.stringify({
        http: createdAdmin.status,
        role: createdAdmin.data?.admin?.role,
        hashVerified: hashMatches,
        storedPermissions: limitedAdminRow?.permissions,
        plaintextLeaked: adminPlaintextLeaked,
        temporaryPasswordReturned: typeof createdAdmin.data?.temporaryPassword !== 'undefined',
      }),
      evidence: `adminId=${limitedId}; hashPrefix=${short(adminUserRow?.password_hash, 7)}`,
    });

  const permissionUpdate = await api(`/admin/admins/${limitedId}/permissions`, {
    method: 'PUT', token: adminToken, body: { permissions: ['audit.view', 'settings.manage'] },
  });
  const adminsAfterUpdate = await api('/admin/admins', { token: adminToken });
  const updatedAdmin = (adminsAfterUpdate.data?.admins || []).find((admin) => admin.email === limitedEmail);
  const permissionAudit = await waitForAudit('permission.changed', { userId: adminId });
  check('ADMIN-004', 'admin permission update persists and is audited',
    permissionUpdate.status === 200 && permissionUpdate.data?.success === true
      && ['audit.view', 'settings.manage'].every((key) => updatedAdmin?.permissions?.includes(key))
      && permissionAudit,
    {
      expected: '200, both permissions returned by /admin/admins, permission.changed audit row for main admin',
      actual: JSON.stringify({
        http: permissionUpdate.status,
        persisted: updatedAdmin?.permissions || [],
        audit: permissionAudit,
      }),
      evidence: `adminId=${limitedId}`,
    });

  const suspendAdminEmail = `qa10-suspend-admin-${STAMP}@example.com`;
  const suspendAdminPassword = `QaSuspend${STAMP}!`;
  const suspendAdmin = await api('/admin/admins', {
    method: 'POST', token: adminToken,
    body: { name: `QA10 Suspend ${STAMP}`, email: suspendAdminEmail, password: suspendAdminPassword, permissions: ['audit.view'] },
  });
  const suspendAdminId = idOf(suspendAdmin.data?.admin);
  state.adminUserIds.push(suspendAdminId);
  const suspendAdminLogin = await api('/auth/login', {
    method: 'POST', body: { email: suspendAdminEmail, password: suspendAdminPassword },
  });
  const suspendedUser = await registerUser('qa10-suspend-user');
  state.userIds.push(suspendedUser.user.id);
  const adminSuspension = await api(`/admin/admins/${suspendAdminId}/permissions`, {
    method: 'PUT', token: adminToken, body: { permissions: ['audit.view'], status: 'suspended' },
  });
  const userSuspension = await api(`/admin/users/${suspendedUser.user.id}`, {
    method: 'PUT', token: adminToken, body: { status: 'suspended' },
  });
  const [suspendedAdminMe, suspendedUserMe] = await Promise.all([
    api('/auth/me', { token: suspendAdminLogin.data?.token }),
    api('/auth/me', { token: suspendedUser.token }),
  ]);
  check('ADMIN-005', 'suspending admin/user immediately invalidates their tokens with the suspended message',
    suspendAdminLogin.status === 200 && adminSuspension.status === 200 && userSuspension.status === 200
      && suspendedAdminMe.status === 401 && suspendedAdminMe.data?.message === 'This account is suspended'
      && suspendedUserMe.status === 401 && suspendedUserMe.data?.message === 'This account is suspended',
    {
      expected: 'HTTP 401 and "This account is suspended" for both suspended tokens',
      actual: JSON.stringify({
        adminSuspend: adminSuspension.status,
        userSuspend: userSuspension.status,
        adminMe: { http: suspendedAdminMe.status, message: suspendedAdminMe.data?.message },
        userMe: { http: suspendedUserMe.status, message: suspendedUserMe.data?.message },
      }),
      evidence: `adminId=${suspendAdminId}; userId=${suspendedUser.user.id}`,
    });

  const adminDeletion = await api(`/admin/admins/${limitedId}`, { method: 'DELETE', token: adminToken });
  const adminsAfterDelete = await api('/admin/admins', { token: adminToken });
  const downgraded = limitedId ? await pgOne('SELECT role FROM users WHERE id = $1', [limitedId]) : null;
  const removalAudit = await waitForAudit('admin.removed', { userId: adminId });
  check('ADMIN-006', 'delete admin removes the listing entry and is audited',
    adminDeletion.status === 200 && adminDeletion.data?.success === true
      && !(adminsAfterDelete.data?.admins || []).some((admin) => admin.email === limitedEmail)
      && downgraded?.role === 'user' && removalAudit,
    {
      expected: '200, email absent from /admin/admins, user role=user, admin.removed audit row',
      actual: JSON.stringify({
        http: adminDeletion.status,
        stillListed: (adminsAfterDelete.data?.admins || []).some((admin) => admin.email === limitedEmail),
        roleAfter: downgraded?.role,
        audit: removalAudit,
      }),
    });

  // --- ADMIN-007/008/009 ------------------------------------------------------
  const stats = await api('/admin/stats', { token: adminToken });
  const statKeys = ['trees', 'people', 'relationships', 'unknownPeople', 'publicTrees', 'privateTrees', 'admins', 'users'];
  check('ADMIN-007', '/admin/stats returns numeric counters for all dashboard keys',
    stats.status === 200 && stats.data?.success === true
      && statKeys.every((key) => Number.isFinite(Number(stats.data.stats?.[key]))),
    {
      expected: statKeys.map((key) => `${key}:number`).join(', '),
      actual: JSON.stringify(stats.data?.stats || {}),
    });

  const usersList = await api(`/admin/users?q=${encodeURIComponent(user.email)}`, { token: adminToken });
  const listedUser = (usersList.data?.users || []).find((item) => String(item.id) === String(user.user.id));
  check('ADMIN-008', '/admin/users lists the isolated user without credential fields',
    usersList.status === 200 && Boolean(listedUser) && listedUser.email === user.email
      && sensitiveKeys(usersList.data.users).length === 0,
    {
      expected: 'user present with email and no password/token/secret fields',
      actual: JSON.stringify({
        http: usersList.status,
        found: Boolean(listedUser),
        sensitiveFields: sensitiveKeys(usersList.data?.users || []),
      }),
    });

  const registrationLogs = await api(
    `/admin/activity-logs?userId=${user.user.id}&action=user.registered`, { token: adminToken }
  );
  const adminActionLogs = await api(
    `/admin/activity-logs?userId=${adminId}&action=permission.changed`, { token: adminToken }
  );
  check('ADMIN-009', '/admin/activity-logs contains registration and admin actions',
    registrationLogs.status === 200 && adminActionLogs.status === 200
      && (registrationLogs.data?.logs || []).some((log) => log.action === 'user.registered')
      && (adminActionLogs.data?.logs || []).some((log) => log.action === 'permission.changed'),
    {
      expected: 'user.registered for the isolated user and permission.changed for the main admin',
      actual: JSON.stringify({
        registration: (registrationLogs.data?.logs || []).length,
        adminActions: (adminActionLogs.data?.logs || []).length,
      }),
    });

  // --- ADMIN-010 -------------------------------------------------------------
  const settingsBefore = await api('/admin/settings', { token: adminToken });
  state.settingsSnapshot = settingsBefore.data?.settings && typeof settingsBefore.data.settings === 'object'
    ? { ...settingsBefore.data.settings } : null;
  const settingsKey = `qa10Flag_${STAMP.replace(/-/g, '_')}`;
  const settingsPut = await api('/admin/settings', {
    method: 'PUT', token: adminToken, body: { settings: { [settingsKey]: true } },
  });
  const settingsAfter = await api('/admin/settings', { token: adminToken });
  const settingsAudit = await waitForAudit('settings.changed', { userId: adminId });
  check('ADMIN-010', '/admin/settings GET/PUT persists values and audits the change',
    settingsBefore.status === 200 && settingsBefore.data?.success === true
      && settingsPut.status === 200 && settingsPut.data?.settings?.[settingsKey] === true
      && settingsAfter.data?.settings?.[settingsKey] === true && settingsAudit,
    {
      expected: 'GET 200, PUT 200, value persisted on a fresh GET, settings.changed audit row',
      actual: JSON.stringify({
        get: settingsBefore.status,
        put: settingsPut.status,
        persisted: settingsAfter.data?.settings?.[settingsKey] === true,
        audit: settingsAudit,
      }),
      evidence: `key=${settingsKey}`,
    });
  if (state.settingsSnapshot) {
    await api('/admin/settings', {
      method: 'PUT', token: adminToken, body: { settings: state.settingsSnapshot },
    });
  }

  // --- ADMIN-011 -------------------------------------------------------------
  const treeATitle = `QA10 Tree A ${unique('tree')}`;
  const treeBTitle = `QA10 Tree B ${unique('tree')}`;
  const treeA = await createTree(user.token, treeATitle);
  const treeB = await createTree(user.token, treeBTitle);
  state.trees.push({ id: treeA.id, token: user.token }, { id: treeB.id, token: user.token });
  const personA = await addMember(user.token, treeA.id, { originalName: `QA10 Person A ${STAMP}` });
  const personB = await addMember(user.token, treeA.id, { originalName: `QA10 Person B ${STAMP}` });
  const relationship = await api('/relationships', {
    method: 'POST', token: user.token,
    body: { treeId: treeA.id, source: personA.id, target: personB.id, relationType: 'father', parentRole: 'father' },
  });
  const [adminTrees, adminPeople, adminRelationships] = await Promise.all([
    api(`/admin/trees?q=${encodeURIComponent(unique('tree'))}`, { token: adminToken }),
    api('/admin/people?limit=100', { token: adminToken }),
    api('/admin/relationships?limit=100', { token: adminToken }),
  ]);
  const listedTrees = (adminTrees.data?.trees || []).map((tree) => String(tree.id));
  const listedPeople = (adminPeople.data?.people || []).map((person) => String(person.id));
  const listedRelationships = (adminRelationships.data?.relationships || []).map((rel) => String(rel.id));
  check('ADMIN-011', '/admin/trees, /admin/people and /admin/relationships list isolated cross-tree rows',
    adminTrees.status === 200 && adminPeople.status === 200 && adminRelationships.status === 200
      && [treeA.id, treeB.id].every((id) => listedTrees.includes(String(id)))
      && [personA.id, personB.id].every((id) => listedPeople.includes(String(id)))
      && listedRelationships.includes(String(relationship.data?.relationship?.id)),
    {
      expected: 'both isolated trees, both people and the new relationship visible to the main admin',
      actual: JSON.stringify({
        trees: [treeA.id, treeB.id].filter((id) => listedTrees.includes(String(id))).length,
        people: [personA.id, personB.id].filter((id) => listedPeople.includes(String(id))).length,
        relationshipFound: listedRelationships.includes(String(relationship.data?.relationship?.id)),
      }),
    });

  // --- ADMIN-012 -------------------------------------------------------------
  state.announcementTitle = `QA10 Announcement ${STAMP}`;
  const announcement = await api('/admin/announcements', {
    method: 'POST', token: adminToken,
    body: { title: state.announcementTitle, body: 'QA phase 10 announcement fixture.', audience: { roles: ['user'] } },
  });
  const announcements = await api('/admin/announcements', { token: adminToken });
  const announcementAudit = await waitForAudit('announcement.created', { userId: adminId });
  check('ADMIN-012', '/admin/announcements creates and lists an announcement with an audit row',
    announcement.status === 201 && Boolean(announcement.data?.announcement?.id)
      && announcements.status === 200
      && (announcements.data?.announcements || []).some((item) => item.id === announcement.data.announcement.id)
      && announcementAudit,
    {
      expected: '201, id present in GET list, announcement.created audit row',
      actual: JSON.stringify({
        http: announcement.status,
        listed: (announcements.data?.announcements || []).some((item) => item.id === announcement.data?.announcement?.id),
        audit: announcementAudit,
      }),
    });

  // --- ADMIN-013 -------------------------------------------------------------
  const backup = await api('/admin/backups', {
    method: 'POST', token: adminToken, body: { treeId: treeA.id },
  });
  const backups = await api(`/admin/backups?treeId=${treeA.id}`, { token: adminToken });
  const archive = await api(`/admin/backups/${treeA.id}/archive`, { token: adminToken });
  const [userBackupList, userBackupCreate, userArchive] = await Promise.all([
    api('/admin/backups', { token: user.token }),
    api('/admin/backups', { method: 'POST', token: user.token, body: { treeId: treeA.id } }),
    api(`/admin/backups/${treeA.id}/archive`, { token: user.token }),
  ]);
  check('ADMIN-013', '/admin/backups create/list/archive works for admin and denies normal user',
    backup.status === 201 && backup.data?.job?.status === 'completed' && Boolean(backup.data.job.archiveId)
      && backups.status === 200 && (backups.data?.jobs || []).some((job) => job.id === backup.data.job.id)
      && archive.status === 200 && archive.data?.source === 'archive' && Boolean(archive.data.archive)
      && [userBackupList, userBackupCreate, userArchive].every((result) => result.status === 403),
    {
      expected: '201 completed job, listed, archive readable; three 403s for a normal user',
      actual: JSON.stringify({
        create: backup.status,
        jobStatus: backup.data?.job?.status,
        listed: (backups.data?.jobs || []).some((job) => job.id === backup.data?.job?.id),
        archive: archive.status,
        denied: [userBackupList.status, userBackupCreate.status, userArchive.status],
      }),
      evidence: `treeId=${treeA.id}`,
    });

  // --- ADMIN-014 -------------------------------------------------------------
  const newOwner = await registerUser('qa10-new-owner');
  state.userIds.push(newOwner.user.id);
  const transfer = await api('/admin/transfer-ownership', {
    method: 'PUT', token: adminToken, body: { treeId: treeB.id, newOwnerId: newOwner.user.id },
  });
  const ownerRow = await pgOne('SELECT owner_id FROM family_trees WHERE id = $1', [treeB.id]);
  const transferAudit = await waitForAudit('tree.ownership_transferred', { userId: adminId, treeId: treeB.id });
  check('ADMIN-014', '/admin/transfer-ownership changes the Neon owner and audits it',
    transfer.status === 200 && String(ownerRow?.owner_id) === String(newOwner.user.id) && transferAudit,
    {
      expected: '200, family_trees.owner_id=newOwnerId, tree.ownership_transferred audit row',
      actual: JSON.stringify({
        http: transfer.status,
        ownerMatches: String(ownerRow?.owner_id) === String(newOwner.user.id),
        audit: transferAudit,
      }),
      evidence: `treeId=${treeB.id}`,
    });
  state.trees.find((entry) => entry.id === treeB.id).token = adminToken;

  // --- ADMIN-015 -------------------------------------------------------------
  const exportResult = await api(`/trees/${treeA.id}/export?format=kinmap`, { token: user.token });
  const importFilename = `${unique('qa10-import')}.kinmap`;
  const importResult = await api('/trees/import', {
    method: 'POST', token: user.token,
    body: { title: `QA10 Imported ${STAMP}`, filename: importFilename, payload: exportResult.data },
  });
  const importedTree = importResult.data?.tree;
  if (importedTree?.id) state.trees.push({ id: importedTree.id, token: user.token });
  const [importHistory, exportHistory] = await Promise.all([
    api('/admin/import-history?limit=100', { token: adminToken }),
    api('/admin/export-history?limit=100', { token: adminToken }),
  ]);
  const matchingImport = (importHistory.data?.history || []).find((row) => row.filename === importFilename);
  const matchingExport = (exportHistory.data?.history || []).find(
    (row) => String(row.treeId) === String(treeA.id) && row.format === 'kinmap'
  );
  check('ADMIN-015', '/admin/import-history and /admin/export-history contain the isolated rows',
    exportResult.status === 200 && importResult.status === 201
      && importHistory.status === 200 && exportHistory.status === 200
      && Boolean(matchingImport) && Boolean(matchingExport)
      && String(matchingImport?.userId) === String(user.user.id)
      && String(matchingExport?.userId) === String(user.user.id),
    {
      expected: 'import row with the unique filename and export row for the isolated tree, both by the isolated user',
      actual: JSON.stringify({
        importFound: Boolean(matchingImport),
        exportFound: Boolean(matchingExport),
        importUserMatches: String(matchingImport?.userId) === String(user.user.id),
        exportUserMatches: String(matchingExport?.userId) === String(user.user.id),
      }),
      evidence: `treeId=${treeA.id}; filename=${importFilename}`,
    });

  // --- ADMIN-016..024: authorization hardening -------------------------------
  const mainAdminBefore = adminId ? await pgOne(
    'SELECT role, status, password_hash FROM users WHERE id = $1', [adminId]
  ) : null;
  const mainRePromote = await api('/admin/admins', {
    method: 'POST', token: adminToken,
    body: {
      name: `QA10 Main Repromote ${STAMP}`, email: ADMIN_EMAIL,
      password: `QaMainReset${STAMP}!`, permissions: ['audit.view'],
    },
  });
  const mainAdminAfter = adminId ? await pgOne(
    'SELECT role, status, password_hash FROM users WHERE id = $1', [adminId]
  ) : null;
  check('ADMIN-016', 'create admin cannot re-promote or reset the main administrator password',
    mainRePromote.status === 403 && /main administrator/i.test(String(mainRePromote.data?.message || ''))
      && mainAdminBefore?.role === 'main_admin' && mainAdminAfter?.role === 'main_admin'
      && mainAdminAfter?.status === 'active'
      && mainAdminAfter?.password_hash === mainAdminBefore?.password_hash,
    {
      expected: 'HTTP 403 with "main administrator"; role/status/password_hash unchanged in Neon',
      actual: JSON.stringify({
        http: mainRePromote.status,
        message: mainRePromote.data?.message,
        roleBefore: mainAdminBefore?.role,
        roleAfter: mainAdminAfter?.role,
        statusAfter: mainAdminAfter?.status,
        passwordUnchanged: mainAdminAfter?.password_hash === mainAdminBefore?.password_hash,
      }),
      evidence: `email=${ADMIN_EMAIL}; adminId=${adminId || 'missing'}`,
      files: ['backend/controllers/adminController.js'],
      fix: 'createAdmin must reject an existing main_admin before any password or role write.',
      retest: 'node scripts/qa/phase-10-admin.mjs',
    });

  const existingAdminBefore = suspendAdminId ? await pgOne(
    'SELECT role, status, password_hash FROM users WHERE id = $1', [suspendAdminId]
  ) : null;
  const adminRePromote = await api('/admin/admins', {
    method: 'POST', token: adminToken,
    body: {
      name: `QA10 Admin Repromote ${STAMP}`, email: suspendAdminEmail,
      password: `QaAdminReset${STAMP}!`, permissions: ['audit.view'],
    },
  });
  const existingAdminAfter = suspendAdminId ? await pgOne(
    'SELECT role, status, password_hash FROM users WHERE id = $1', [suspendAdminId]
  ) : null;
  check('ADMIN-017', 'create admin cannot re-promote an existing administrator or reset its password',
    adminRePromote.status === 409 && /already an administrator/i.test(String(adminRePromote.data?.message || ''))
      && existingAdminBefore?.role === 'admin' && existingAdminAfter?.role === 'admin'
      && existingAdminAfter?.status === existingAdminBefore?.status
      && existingAdminAfter?.password_hash === existingAdminBefore?.password_hash,
    {
      expected: 'HTTP 409 pointing to the permissions endpoint; role/status/password_hash unchanged in Neon',
      actual: JSON.stringify({
        http: adminRePromote.status,
        message: adminRePromote.data?.message,
        roleAfter: existingAdminAfter?.role,
        statusUnchanged: existingAdminAfter?.status === existingAdminBefore?.status,
        passwordUnchanged: existingAdminAfter?.password_hash === existingAdminBefore?.password_hash,
      }),
      evidence: `adminId=${suspendAdminId || 'missing'}; email=${suspendAdminEmail}`,
      files: ['backend/controllers/adminController.js'],
      fix: 'createAdmin must reject an existing admin with conflict instead of silently updating it.',
      retest: 'node scripts/qa/phase-10-admin.mjs',
    });

  const promoteUser = await registerUser('qa10-promote');
  state.userIds.push(promoteUser.user.id);
  const promoteEmail = promoteUser.email;
  const beforePromotion = await pgOne('SELECT role, status, password_hash FROM users WHERE id = $1', [promoteUser.user.id]);
  const forcedPassword = `QaForced${STAMP}!`;
  const forcedPromotion = await api('/admin/admins', {
    method: 'POST', token: adminToken,
    body: { name: `QA10 Promote ${STAMP}`, email: promoteEmail, password: forcedPassword },
  });
  const afterForced = await pgOne('SELECT role, status, password_hash FROM users WHERE id = $1', [promoteUser.user.id]);
  const originalLogin = await api('/auth/login', {
    method: 'POST', body: { email: promoteEmail, password: 'QaPassw0rd!' },
  });
  const cleanPromotion = await api('/admin/admins', {
    method: 'POST', token: adminToken,
    body: { name: `QA10 Promote ${STAMP}`, email: promoteEmail, permissions: ['audit.view'] },
  });
  const promotedId = idOf(cleanPromotion.data?.admin);
  if (promotedId) state.adminUserIds.push(promotedId);
  const afterClean = await pgOne('SELECT role, status, password_hash FROM users WHERE id = $1', [promoteUser.user.id]);
  const promotedRow = promotedId ? await pgOne(
    'SELECT permissions::text AS permissions, status FROM admins WHERE user_id = $1', [promotedId]
  ) : null;
  const tempPassword = cleanPromotion.data?.temporaryPassword;
  const passwordUnchanged = Boolean(beforePromotion?.password_hash
    && afterClean?.password_hash === beforePromotion.password_hash);
  check('ADMIN-018', 'existing ordinary account is promoted without changing or returning a password',
    forcedPromotion.status === 400 && /password cannot be set/i.test(String(forcedPromotion.data?.message || ''))
      && afterForced?.role === 'user' && originalLogin.status === 200
      && cleanPromotion.status === 201 && promotedId && afterClean?.role === 'admin'
      && afterClean?.status === 'active' && !tempPassword && passwordUnchanged
      && (promotedRow?.permissions || '').includes('audit.view'),
    {
      expected: '400 for supplied password, original credentials intact, then 201 promotion with no temporary password returned and an unchanged password hash',
      actual: JSON.stringify({
        forcedStatus: forcedPromotion.status,
        forcedMessage: forcedPromotion.data?.message,
        originalLogin: originalLogin.status,
        roleAfterForced: afterForced?.role,
        promotion: cleanPromotion.status,
        tempPasswordReturned: Boolean(tempPassword),
        passwordHashUnchanged: passwordUnchanged,
        roleAfterClean: afterClean?.role,
        storedPermissions: promotedRow?.permissions,
      }),
      evidence: `adminId=${promotedId || 'missing'}; userId=${promoteUser.user.id}`,
      files: ['backend/controllers/adminController.js'],
      fix: 'ADMIN-018 originally expected a returned temporary password that was never applied; createAdmin now returns a generated password only for newly created admins and preserves an existing account hash.',
      retest: 'node scripts/qa/phase-10-admin.mjs (pass after API restart with the updated createAdmin response)',
    });

  const mainPermissionAttempt = await api(`/admin/admins/${adminId}/permissions`, {
    method: 'PUT', token: adminToken,
    body: { permissions: [], status: 'suspended' },
  });
  const mainAfterPermissionAttempt = adminId ? await pgOne(
    'SELECT role, status, password_hash FROM users WHERE id = $1', [adminId]
  ) : null;
  check('ADMIN-019', 'main administrator cannot be modified through the permissions route, even by itself',
    mainPermissionAttempt.status === 403
      && /main administrator/i.test(String(mainPermissionAttempt.data?.message || ''))
      && mainAfterPermissionAttempt?.role === 'main_admin'
      && mainAfterPermissionAttempt?.status === 'active'
      && mainAfterPermissionAttempt?.password_hash === mainAdminBefore?.password_hash,
    {
      expected: 'HTTP 403; main_admin role, active status and password hash unchanged in Neon',
      actual: JSON.stringify({
        http: mainPermissionAttempt.status,
        message: mainPermissionAttempt.data?.message,
        roleAfter: mainAfterPermissionAttempt?.role,
        statusAfter: mainAfterPermissionAttempt?.status,
        passwordUnchanged: mainAfterPermissionAttempt?.password_hash === mainAdminBefore?.password_hash,
      }),
      evidence: `targetId=${adminId || 'missing'}; actor is the same main admin`,
      files: ['backend/controllers/adminController.js'],
      fix: 'updateAdmin must reject every main_admin target before applying patches.',
      retest: 'node scripts/qa/phase-10-admin.mjs',
    });

  // The user-management route enforces the same rule for the main admin actor,
  // which is the only actor allowed to reach these account routes here.
  const selfSuspension = await api(`/admin/users/${adminId}`, {
    method: 'PUT', token: adminToken, body: { status: 'suspended' },
  });
  const selfAfter = await pgOne('SELECT status FROM users WHERE id = $1', [adminId]);
  check('ADMIN-020', 'an actor cannot suspend its own account',
    selfSuspension.status === 400 && /cannot suspend your own account/i.test(String(selfSuspension.data?.message || ''))
      && selfAfter?.status === 'active',
    {
      expected: 'HTTP 400 with the self-suspension message and users.status still active',
      actual: JSON.stringify({
        http: selfSuspension.status,
        message: selfSuspension.data?.message,
        storedStatus: selfAfter?.status,
      }),
      evidence: `userId=${adminId || 'missing'}; actor is the same main admin`,
      files: ['backend/controllers/adminController.js'],
      fix: 'Self-targeting status changes must be rejected before any write.',
      retest: 'node scripts/qa/phase-10-admin.mjs',
    });

  // Use a dedicated tree: the successful transfer must not disturb treeA,
  // which later checks still expect to be owned by the original user.
  const transferTree = await createTree(user.token, `Qa10 Transfer ${STAMP}`);
  const transferEntry = { id: transferTree.id, token: user.token };
  state.trees.push(transferEntry);
  const ownerBeforeTransfer = await pgOne('SELECT owner_id FROM family_trees WHERE id = $1', [transferTree.id]);
  const scopeOwner = await registerUser('qa10-scope-owner');
  state.userIds.push(scopeOwner.user.id);
  const deniedTransfer = await api('/admin/transfer-ownership', {
    method: 'PUT', token: user.token,
    body: { treeId: transferTree.id, newOwnerId: scopeOwner.user.id },
  });
  const ownerAfterDenied = await pgOne('SELECT owner_id FROM family_trees WHERE id = $1', [transferTree.id]);
  const successfulTransfer = await api('/admin/transfer-ownership', {
    method: 'PUT', token: adminToken,
    body: { treeId: transferTree.id, newOwnerId: scopeOwner.user.id },
  });
  if (successfulTransfer.status === 200) transferEntry.token = scopeOwner.token;
  const ownerAfterTransfer = await pgOne('SELECT owner_id FROM family_trees WHERE id = $1', [transferTree.id]);
  check('ADMIN-021', 'transfer-ownership requires an admin actor and writes the real owner',
    deniedTransfer.status === 403 && successfulTransfer.status === 200
      && String(ownerBeforeTransfer?.owner_id) === String(user.user.id)
      && String(ownerAfterDenied?.owner_id) === String(user.user.id)
      && String(ownerAfterTransfer?.owner_id) === String(scopeOwner.user.id),
    {
      expected: '403 for a normal user, 200 for main admin, and family_trees.owner_id changed to the new owner',
      actual: JSON.stringify({
        denied: deniedTransfer.status,
        deniedMessage: deniedTransfer.data?.message,
        allowed: successfulTransfer.status,
        ownerBefore: ownerBeforeTransfer?.owner_id,
        ownerAfterDenied: ownerAfterDenied?.owner_id,
        ownerAfterAllowed: ownerAfterTransfer?.owner_id,
      }),
      evidence: `treeId=${transferTree.id}; oldOwner=${user.user.id}; newOwner=${scopeOwner.user.id}`,
      files: ['backend/controllers/adminController.js', 'backend/utils/access.js'],
      fix: 'assertTreePermissionAsync(user, tree, "tree.edit") must run before updating owner_id.',
      retest: 'node scripts/qa/phase-10-admin.mjs',
    });

  const sameOwnerTransfer = await api('/admin/transfer-ownership', {
    method: 'PUT', token: adminToken,
    body: { treeId: treeA.id, newOwnerId: user.user.id },
  });
  const ownerAfterSameOwner = await pgOne('SELECT owner_id FROM family_trees WHERE id = $1', [treeA.id]);
  check('ADMIN-022', 'transfer-ownership rejects transferring to the current owner',
    sameOwnerTransfer.status === 400 && /already owns/i.test(String(sameOwnerTransfer.data?.message || ''))
      && String(ownerAfterSameOwner?.owner_id) === String(user.user.id),
    {
      expected: 'HTTP 400 with "already owns" and owner_id unchanged in Neon',
      actual: JSON.stringify({
        http: sameOwnerTransfer.status,
        message: sameOwnerTransfer.data?.message,
        ownerAfter: ownerAfterSameOwner?.owner_id,
      }),
      evidence: `treeId=${treeA.id}; ownerId=${user.user.id}`,
      files: ['backend/controllers/adminController.js'],
      fix: 'Compare the requested new owner with family_trees.owner_id before writing.',
      retest: 'node scripts/qa/phase-10-admin.mjs',
    });

  const missingTreeId = `qa10-missing-${STAMP}`;
  const jobsBeforeScope = await pgCount('SELECT count(*)::int AS n FROM backup_jobs WHERE tree_id = $1', [treeA.id]);
  const [missingCreate, missingArchive, missingScopedList, deniedBackupList, globalList] = await Promise.all([
    api('/admin/backups', { method: 'POST', token: adminToken, body: { treeId: missingTreeId } }),
    api(`/admin/backups/${missingTreeId}/archive`, { token: adminToken }),
    api(`/admin/backups?treeId=${missingTreeId}`, { token: adminToken }),
    api('/admin/backups', { token: user.token }),
    api('/admin/backups', { token: adminToken }),
  ]);
  const jobsAfterScope = await pgCount('SELECT count(*)::int AS n FROM backup_jobs WHERE tree_id = $1', [treeA.id]);
  check('ADMIN-023', 'backup routes load the requested tree and deny non-admin callers',
    missingCreate.status === 404 && missingArchive.status === 404
      && missingScopedList.status === 404 && deniedBackupList.status === 403
      && globalList.status === 200 && jobsAfterScope === jobsBeforeScope,
    {
      expected: '404 for missing tree on create/archive/scoped list, 403 for a normal user, 200 for unfiltered admin list, no new backup_jobs rows',
      actual: JSON.stringify({
        missingCreate: missingCreate.status,
        missingArchive: missingArchive.status,
        missingScopedList: missingScopedList.status,
        normalUserList: deniedBackupList.status,
        adminGlobalList: globalList.status,
        jobsBefore: jobsBeforeScope,
        jobsAfter: jobsAfterScope,
      }),
      evidence: `missingTreeId=${missingTreeId}; realTreeId=${treeA.id}`,
      files: ['backend/controllers/adminController.js'],
      fix: 'readBackup/listBackups must load the tree from params/query and createBackup must check download access before writing.',
      retest: 'node scripts/qa/phase-10-admin.mjs',
    });

  const jobsBeforeBadKeys = await pgCount('SELECT count(*)::int AS n FROM backup_jobs WHERE tree_id = $1', [treeA.id]);
  const badBackupWrite = await api('/admin/backups', {
    method: 'POST', token: adminToken,
    body: { treeId: treeA.id, deleted: true, revoked: true, removed: true, applied: true },
  });
  const jobsAfterBadKeys = await pgCount('SELECT count(*)::int AS n FROM backup_jobs WHERE tree_id = $1', [treeA.id]);
  const badKeysMessage = JSON.stringify(badBackupWrite.data?.errors || []);
  check('ADMIN-024', 'unsupported backup write keys are rejected instead of silently ignored',
    badBackupWrite.status === 400 && /unsupported backup field/i.test(badKeysMessage)
      && /deleted|revoked|removed|applied/.test(badKeysMessage)
      && jobsAfterBadKeys === jobsBeforeBadKeys,
    {
      expected: 'HTTP 400 naming the unsupported keys and no backup_jobs row created',
      actual: JSON.stringify({
        http: badBackupWrite.status,
        message: badBackupWrite.data?.message,
        errors: badBackupWrite.data?.errors,
        jobsBefore: jobsBeforeBadKeys,
        jobsAfter: jobsAfterBadKeys,
      }),
      evidence: `treeId=${treeA.id}; keys=deleted,revoked,removed,applied`,
      files: ['backend/routes/admin.js'],
      fix: 'Validate backup write-body keys and fail with 400 before any job write.',
      retest: 'node scripts/qa/phase-10-admin.mjs',
    });

  info('phase 10 isolated trees', state.trees.map((entry) => entry.id).join(', '));
}

main()
  .catch((error) => {
    check('PHASE-10-RUNTIME', 'phase 10 script completes without crashing', false, {
      expected: 'no uncaught exception',
      actual: short(error.stack || error.message, 500),
    });
  })
  .finally(async () => {
    try {
      await cleanup();
    } catch (error) {
      check('PHASE-10-CLEANUP', 'phase 10 fixtures removed', false, {
        expected: 'isolated trees, admins and users removed; settings restored',
        actual: short(error.message, 300),
      });
    }
    try {
      await close();
    } finally {
      finish('phase-10-admin');
    }
  });
