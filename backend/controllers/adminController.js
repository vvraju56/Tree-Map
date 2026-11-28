'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const repo = require('../repositories/NeonRepository');
const {
  PERMISSIONS, assertTreePermissionAsync, serializeUser, serializeTreeSummary,
} = require('../utils/access');
const { writeAudit } = require('../middleware/auth');
const { badRequest, conflict, forbidden, notFound } = require('../utils/errors');
const { notifyUsers } = require('../services/notifications');
const tursoArchive = require('../db/turso');
const { buildBackup } = require('../utils/exporter');

const SETTINGS_KEY = 'global';
const ACTIVITY_LIMIT = 1000;

function assertMainAdmin(user) {
  if (!user || user.role !== 'main_admin') throw forbidden('Only the main administrator can do this');
}

function cleanPermissions(value) {
  const list = Array.isArray(value) ? value : [];
  return [...new Set(list.map(String).filter((key) => PERMISSIONS.has(key)))];
}

function pagination(query) {
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 25, 1), 100);
  return { page, limit, skip: (page - 1) * limit };
}

const idOf = (value) => String((value && typeof value === 'object') ? (value._id || value.id || '') : (value || ''));

function compareCreatedAtDesc(a, b) {
  return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
}

exports.getAdmins = async (req, res) => {
  assertMainAdmin(req.user);
  const admins = await repo.listAdmins();
  res.json({ success: true, admins: admins.map(serializeUser) });
};

exports.createAdmin = async (req, res) => {
  assertMainAdmin(req.user);
  const email = String(req.body.email || '').trim().toLowerCase();
  const suppliedPassword = req.body.password ? String(req.body.password) : null;

  const existing = await repo.findUserByEmail(email);
  if (existing) {
    // This route only creates promotions of ordinary accounts. Existing
    // administrators must be edited through the permissions endpoint, and no
    // existing account may have its password replaced here.
    if (existing.role === 'main_admin') {
      throw forbidden('The main administrator account cannot be modified here');
    }
    if (existing.role === 'admin') {
      throw conflict('This account is already an administrator; use the permissions endpoint');
    }
    if (suppliedPassword) throw badRequest('Password cannot be set for an existing account');
  }

  let user;
  let temporaryPassword = null;
  if (existing) {
    // Find-or-create: promote an existing ordinary account without touching
    // its credentials, and never return a password that was not applied.
    user = await repo.updateUser(existing.id, { role: 'admin', status: 'active' });
  } else {
    temporaryPassword = suppliedPassword || crypto.randomBytes(9).toString('base64url').slice(0, 12);
    if (temporaryPassword.length < 6) throw badRequest('Password must be at least 6 characters');
    const passwordHash = await bcrypt.hash(temporaryPassword, 12);
    user = await repo.createUser({
      name: String(req.body.name || 'Administrator').trim(),
      email,
      passwordHash,
      role: 'admin',
      status: 'active',
      profile: {},
    });
  }

  await repo.upsertAdmin({
    userId: user.id,
    permissions: cleanPermissions(req.body.permissions),
    addedBy: idOf(req.user),
  });

  // The route's audit('admin.added') middleware records this action.
  res.status(201).json({
    success: true,
    admin: serializeUser(user),
    ...(temporaryPassword && !suppliedPassword ? { temporaryPassword } : {}),
  });
};

exports.updateAdmin = async (req, res) => {
  assertMainAdmin(req.user);
  const userId = String(req.params.id || '');
  let user = await repo.findUserById(userId);
  if (!user || !['admin', 'main_admin'].includes(user.role)) throw notFound('Administrator not found');
  if (user.role === 'main_admin') {
    throw forbidden('The main administrator account cannot be modified here');
  }

  const userPatch = {};
  const adminPatch = { userId: user.id };
  const admin = await repo.getAdmin(user.id);
  adminPatch.permissions = admin ? admin.permissions || [] : [];
  adminPatch.status = admin ? admin.status || 'active' : 'active';
  adminPatch.addedBy = admin ? admin.addedBy : idOf(req.user);

  const isSelf = idOf(req.user) === String(user.id);
  if (req.body.permissions !== undefined) {
    const nextPermissions = cleanPermissions(req.body.permissions);
    if (isSelf && adminPatch.permissions.some((key) => !nextPermissions.includes(key))) {
      throw badRequest('You cannot demote your own account');
    }
    adminPatch.permissions = nextPermissions;
  }
  if (req.body.status !== undefined) {
    if (!['active', 'suspended'].includes(req.body.status)) throw badRequest('Invalid status');
    if (isSelf && req.body.status !== 'active') throw badRequest('You cannot suspend your own account');
    userPatch.status = req.body.status;
    adminPatch.status = req.body.status;
  }
  if (req.body.name !== undefined) userPatch.name = String(req.body.name).trim();

  user = await repo.updateUser(user.id, userPatch);
  await repo.upsertAdmin(adminPatch);

  // The route's audit('permission.changed') middleware records this action.
  res.json({ success: true, admin: serializeUser(user) });
};

exports.deleteAdmin = async (req, res) => {
  assertMainAdmin(req.user);
  const user = await repo.findUserById(String(req.params.id || ''));
  if (!user || user.role !== 'admin') throw notFound('Administrator not found');

  const admin = await repo.getAdmin(user.id);
  if (admin) await repo.deleteAdmin(admin.id);
  // Keep the account, but remove its administrator privileges.
  await repo.updateUser(user.id, { role: 'user' });

  // The route's audit('admin.removed') middleware records this action.
  res.json({ success: true, message: 'Administrator removed' });
};

exports.getStats = async (_req, res) => {
  const stats = await repo.listAdminStats();
  res.json({
    success: true,
    stats: {
      trees: stats.trees,
      people: stats.people,
      relationships: stats.relationships,
      unknownPeople: stats.unknownPeople,
      publicTrees: stats.publicTrees,
      privateTrees: stats.privateTrees,
      admins: stats.admins,
      users: stats.users,
    },
  });
};

exports.getUsers = async (req, res) => {
  const { page, limit, skip } = pagination(req.query);
  let users = await repo.listUsers();

  if (req.query.role) users = users.filter((u) => u.role === String(req.query.role));
  if (req.query.status) users = users.filter((u) => u.status === String(req.query.status));
  if (req.query.q) {
    const term = String(req.query.q).toLowerCase();
    users = users.filter((u) =>
      String(u.name || '').toLowerCase().includes(term) ||
      String(u.email || '').toLowerCase().includes(term));
  }

  users.sort(compareCreatedAtDesc);
  const total = users.length;
  res.json({
    success: true,
    users: users.slice(skip, skip + limit).map(serializeUser),
    pagination: { page, limit, total },
  });
};

exports.updateUser = async (req, res) => {
  const target = await repo.findUserById(String(req.params.id || ''));
  if (!target) throw notFound('User not found');
  const actorIsMainAdmin = req.user?.role === 'main_admin';
  const actorId = idOf(req.user);
  if (target.role === 'main_admin' && !actorIsMainAdmin) {
    throw forbidden('The main administrator account cannot be modified here');
  }

  const patch = {};
  if (req.body.name !== undefined) patch.name = String(req.body.name).trim();
  if (req.body.email !== undefined) {
    const email = String(req.body.email).trim().toLowerCase();
    const existing = await repo.findUserByEmail(email);
    if (existing && String(existing.id) !== String(target.id)) throw conflict('Email is already in use');
    patch.email = email;
  }
  if (req.body.status !== undefined) {
    if (!['active', 'suspended'].includes(req.body.status)) throw badRequest('Invalid status');
    if (String(target.id) === actorId && req.body.status !== 'active') {
      throw badRequest('You cannot suspend your own account');
    }
    patch.status = req.body.status;
  }
  if (req.body.role !== undefined) {
    if (!actorIsMainAdmin) throw forbidden('Only the main administrator can change roles');
    if (!['user', 'admin', 'main_admin'].includes(req.body.role)) throw badRequest('Invalid role');
    if (String(target.id) === actorId && req.body.role !== 'main_admin') {
      throw badRequest('You cannot demote the main administrator account');
    }
    patch.role = req.body.role;
  }

  if (!Object.keys(patch).length) throw badRequest('No changes supplied');
  const updated = await repo.updateUser(target.id, patch);
  await writeAudit(actorId, 'user.updated', {
    ip: req.ip,
    details: { userId: String(target.id), changes: Object.keys(patch) },
  });
  res.json({ success: true, user: serializeUser(updated) });
};

exports.deleteUser = async (req, res) => {
  assertMainAdmin(req.user);
  const target = await repo.findUserById(String(req.params.id || ''));
  if (!target) throw notFound('User not found');
  if (target.role === 'main_admin') throw forbidden('The main administrator account cannot be deleted');
  if (String(target.id) === idOf(req.user)) throw badRequest('You cannot delete your own account');

  await repo.deleteUser(target.id);
  await writeAudit(idOf(req.user), 'user.deleted', {
    ip: req.ip,
    details: { userId: String(target.id), email: target.email },
  });
  res.json({ success: true, message: 'User deleted' });
};

exports.getImportHistory = async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
  const history = await repo.listImportHistory({ limit });
  res.json({ success: true, history });
};

exports.getExportHistory = async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
  const history = await repo.listExportHistory({ limit });
  res.json({ success: true, history });
};

exports.getActivityLogs = async (req, res) => {
  const { page, limit, skip } = pagination(req.query);
  let logs = await repo.listActivity({ limit: ACTIVITY_LIMIT });

  if (req.query.action) logs = logs.filter((log) => log.action === String(req.query.action));
  if (req.query.treeId) logs = logs.filter((log) => String(log.treeId || '') === String(req.query.treeId));
  if (req.query.userId) logs = logs.filter((log) => String(log.userId || '') === String(req.query.userId));

  if (req.query.from || req.query.to) {
    const from = req.query.from ? new Date(req.query.from) : null;
    const to = req.query.to ? new Date(req.query.to) : null;
    logs = logs.filter((log) => {
      const at = new Date(log.createdAt || 0).getTime();
      return (!from || at >= from.getTime()) && (!to || at <= to.getTime());
    });
  }

  logs.sort(compareCreatedAtDesc);
  const total = logs.length;
  const pageOfLogs = logs.slice(skip, skip + limit);
  const userCache = new Map();
  const treeCache = new Map();

  const populated = await Promise.all(pageOfLogs.map(async (log) => {
    const userId = log.userId ? String(log.userId) : null;
    const treeId = log.treeId ? String(log.treeId) : null;

    if (userId && !userCache.has(userId)) userCache.set(userId, await repo.findUserById(userId));
    if (treeId && !treeCache.has(treeId)) treeCache.set(treeId, await repo.getTree(treeId));

    const user = userId ? userCache.get(userId) : null;
    const tree = treeId ? treeCache.get(treeId) : null;
    return {
      ...log,
      user: user ? { id: user.id, name: user.name, email: user.email, role: user.role } : null,
      tree: tree ? { id: tree.id, title: tree.title } : null,
    };
  }));

  res.json({ success: true, logs: populated, pagination: { page, limit, total } });
};

exports.getSettings = async (_req, res) => {
  const settings = await repo.getAppSettings(SETTINGS_KEY);
  res.json({ success: true, settings });
};

exports.updateSettings = async (req, res) => {
  if (!req.body.settings || typeof req.body.settings !== 'object' || Array.isArray(req.body.settings)) {
    throw badRequest('settings must be an object');
  }
  const settings = await repo.updateAppSettings(SETTINGS_KEY, req.body.settings);
  await writeAudit(idOf(req.user), 'settings.changed', {
    ip: req.ip,
    details: { keys: Object.keys(req.body.settings) },
  });
  res.json({ success: true, settings });
};

/** Admin-only cross-tree reads used by the dashboard tables. */
exports.getTrees = async (req, res) => {
  const { page, limit, skip } = pagination(req.query);
  let trees = await repo.listTreesForUser(null, true);

  if (req.query.q) {
    const term = String(req.query.q).toLowerCase();
    trees = trees.filter((tree) =>
      String(tree.title || '').toLowerCase().includes(term) ||
      String(tree.description || '').toLowerCase().includes(term));
  }
  trees.sort(compareCreatedAtDesc);
  res.json({
    success: true,
    trees: trees.slice(skip, skip + limit).map(serializeTreeSummary),
    pagination: { page, limit, total: trees.length },
  });
};

exports.getPeople = async (req, res) => {
  const limit = pagination(req.query).limit;
  res.json({ success: true, people: await repo.listAllPeople(limit) });
};

exports.getRelationships = async (req, res) => {
  const limit = pagination(req.query).limit;
  res.json({ success: true, relationships: await repo.listAllRelationships(limit) });
};

exports.transferOwnership = async (req, res) => {
  const treeId = idOf(req.body.treeId);
  const tree = await repo.getTree(treeId);
  if (!tree) throw notFound('Tree not found');
  await assertTreePermissionAsync(req.user, tree, 'tree.edit');

  const newOwner = await repo.findUserById(idOf(req.body.newOwnerId));
  if (!newOwner) throw notFound('New owner not found');
  if (String(newOwner.id) === idOf(tree.owner)) throw badRequest('This account already owns the tree');
  if (newOwner.status !== 'active') throw badRequest('The new owner account is not active');

  const updated = await repo.updateTree(tree.id, { ownerId: newOwner.id });

  // The route's audit('tree.ownership_transferred') middleware records this action.
  res.json({ success: true, tree: serializeTreeSummary(updated || tree) });
};

/* -------------------------------------------------------------- announcements */

/** POST /api/admin/announcements — persist and fan out an admin announcement. */
exports.createAnnouncement = async (req, res) => {
  const title = String(req.body.title || '').trim().slice(0, 200);
  const body = String(req.body.body || '').trim().slice(0, 4000);
  if (!title || !body) throw badRequest('title and body are required');

  const audience = req.body.audience && typeof req.body.audience === 'object' ? req.body.audience : {};
  const roles = Array.isArray(audience.roles) ? audience.roles.map(String) : [];
  const users = (await repo.listUsers()).filter((user) => user.status === 'active'
    && (!roles.length || roles.includes(user.role)));
  const recipients = users.map((user) => user.id);

  const announcement = await repo.createAnnouncement({
    authorId: idOf(req.user), title, body, audience, recipientCount: recipients.length,
  });

  const delivery = await notifyUsers(recipients, {
    title, body, eventType: 'admin.announcement',
    data: { type: 'admin.announcement', announcementId: announcement.id },
  });

  res.status(201).json({
    success: true,
    announcement: { ...announcement, delivered: delivery.delivered },
  });
};

exports.listAnnouncements = async (_req, res) => {
  res.json({ success: true, announcements: await repo.listAnnouncements() });
};

/* --------------------------------------------------- on-demand archive backups */

/** POST /api/admin/backups — write a real, labelled archive restore point. */
exports.createBackup = async (req, res) => {
  const tree = await repo.getTree(idOf(req.body.treeId));
  if (!tree) throw notFound('Tree not found');
  await assertTreePermissionAsync(req.user, tree, 'tree.download');
  const treeId = idOf(tree);
  const job = await repo.createBackupJob({ treeId, requestedBy: idOf(req.user) });
  const version = Number(tree.version) || 1;
  const archiveId = `snapshot-${treeId}-${version}-${Date.now()}`;
  const bundle = await repo.getTreeBundle(treeId);
  const payload = buildBackup(bundle.tree, bundle.people, bundle.relationships);

  try {
    await tursoArchive.archiveSnapshot({
      id: archiveId, treeId, version, title: tree.title, payload,
    });
    await tursoArchive.writeFallback({
      id: archiveId, treeId, label: `KinMap archive · ${tree.title}`, payload, version,
    });
  } catch (error) {
    await repo.completeBackupJob(job.id, {
      status: 'failed', details: { error: error.message },
    });
    throw error;
  }

  const completed = await repo.completeBackupJob(job.id, {
    status: 'completed', archiveId, details: { version, people: bundle.people.length },
  });
  await writeAudit(idOf(req.user), 'backup.created', {
    treeId, ip: req.ip, details: { archiveId, version },
  });
  res.status(201).json({ success: true, job: completed });
};

exports.listBackups = async (req, res) => {
  if (req.query.treeId) {
    const tree = await repo.getTree(idOf(req.query.treeId));
    if (!tree) throw notFound('Tree not found');
    await assertTreePermissionAsync(req.user, tree, 'tree.view');
  }
  res.json({ success: true, jobs: await repo.listBackupJobs(req.query.treeId, req.query.limit) });
};

/** GET /api/admin/backups/:treeId/archive — explicitly labelled archive read. */
exports.readBackup = async (req, res) => {
  const tree = await repo.getTree(idOf(req.params.treeId));
  if (!tree) throw notFound('Tree not found');
  await assertTreePermissionAsync(req.user, tree, 'tree.download');
  const archive = await tursoArchive.readFallback(req.params.treeId);
  if (!archive) throw notFound('No archive exists for this tree');
  res.json({ success: true, source: 'archive', archive });
};

/* ------------------------------------------------------------ projection ops */

exports.listSyncFailures = async (req, res) => {
  res.json({ success: true, failures: await repo.listSyncFailures(req.query.limit) });
};

exports.requeueSyncFailures = async (req, res) => {
  const eventId = req.body?.eventId ? String(req.body.eventId) : null;
  const events = await repo.requeueFailedEvents({ eventId, limit: req.body?.limit || 100 });
  await writeAudit(idOf(req.user), 'sync.requeued', {
    ip: req.ip, details: { count: events.length, eventId },
  });
  res.json({ success: true, requeued: events.length, events });
};
