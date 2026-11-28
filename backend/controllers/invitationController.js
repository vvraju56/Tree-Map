'use strict';

const crypto = require('node:crypto');
const repo = require('../repositories/NeonRepository');
const {
  COLLABORATOR_ROLES, PERMISSIONS, permissionsForRole, assertTreePermissionAsync, idOf,
} = require('../utils/access');
const { badRequest, conflict, forbidden, notFound } = require('../utils/errors');
const { writeAudit } = require('../middleware/auth');
const { emitTreeChanged, emitUserEvent, revokeTreeAccess } = require('../services/realtime');
const { notifyUser } = require('../services/notifications');

const tokenHash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const push = (userId, title, body, data = {}) => {
  if (!userId) return;
  notifyUser(userId, { title, body, data }).catch(() => {});
};

function inviteUrl(token) {
  const base = String(process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
  return `${base}/invite/${token}`;
}

/** Optional email delivery hook. Invites always return a copyable link. */
async function deliverInvite(email, url, invite) {
  const webhook = String(process.env.INVITE_WEBHOOK_URL || '').trim();
  if (!webhook) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const response = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: email,
        subject: `You're invited to collaborate on ${invite.treeTitle || 'a KinMap family tree'}`,
        inviteUrl: url,
        role: invite.role,
        message: invite.message || '',
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    return response.ok;
  } catch (error) {
    console.warn('[kinmap][invites] email webhook failed:', error.message);
    return false;
  }
}

function assertValidRole(role) {
  if (!COLLABORATOR_ROLES[String(role || '').toLowerCase()]) {
    throw badRequest(`Role must be one of: ${Object.keys(COLLABORATOR_ROLES).join(', ')}`);
  }
  return String(role).toLowerCase();
}

async function invitationTree(req, treeId) {
  const tree = await repo.getTree(treeId);
  await assertTreePermissionAsync(req.user, tree, 'invite.manage');
  return tree;
}

/* ------------------------------------------------------------------ invites */

exports.createInvitation = async (req, res) => {
  const tree = await invitationTree(req, req.params.treeId);
  const email = String(req.body.email || '').trim().toLowerCase();
  const role = assertValidRole(req.body.role);
  const message = String(req.body.message || '').trim().slice(0, 500);

  const existingUser = await repo.findUserByEmail(email);
  if (existingUser && idOf(existingUser) === idOf(tree.owner)) {
    throw badRequest('The tree owner already has full access');
  }
  const collaborators = await repo.listTreeCollaborators(tree.id);
  if (collaborators.some((person) => String(person.email).toLowerCase() === email)) {
    throw conflict('This person is already a collaborator on this tree');
  }

  const token = crypto.randomBytes(24).toString('base64url');
  let invite;
  try {
    invite = await repo.createTreeInvitation({
      treeId: tree.id,
      email,
      role,
      permissions: permissionsForRole(role),
      tokenHash: tokenHash(token),
      invitedBy: idOf(req.user),
      message,
    });
  } catch (error) {
    if (error.code === '23505') throw conflict('An invitation is already pending for this email');
    throw error;
  }

  const url = inviteUrl(token);
  const emailDelivered = await deliverInvite(email, url, invite);
  await writeAudit(idOf(req.user), 'collaborator.invited', {
    treeId: tree.id, ip: req.ip, details: { email, role },
  });
  emitTreeChanged(tree.id, 'invite.created', { inviteId: invite.id, role }, { actorId: idOf(req.user) });
  if (existingUser) {
    emitUserEvent(existingUser.id, 'invite.created', { inviteId: invite.id, treeId: tree.id, treeTitle: tree.title });
    push(existingUser.id, 'New KinMap invitation', `${req.user.name || 'A family member'} invited you to ${tree.title}`, {
      type: 'invite.created', treeId: tree.id, inviteId: invite.id,
    });
  }

  res.status(201).json({ success: true, invite, inviteUrl: url, emailDelivered });
};

exports.listInvitations = async (req, res) => {
  const tree = await invitationTree(req, req.params.treeId);
  const invites = await repo.listTreeInvitations(tree.id);
  res.json({ success: true, invites });
};

exports.revokeInvitation = async (req, res) => {
  const invite = await repo.findTreeInvitationById(req.params.id);
  if (!invite) throw notFound('Invitation not found');
  await invitationTree(req, invite.treeId);
  if (invite.status !== 'pending') {
    throw conflict(`This invitation has already been ${invite.status}`);
  }
  if (invite.expiresAt && new Date(invite.expiresAt).getTime() < Date.now()) {
    throw conflict('This invitation has expired');
  }

  const result = await repo.revokeTreeInvitation(invite.id);
  if (!result?.revoked) throw conflict('This invitation is no longer pending');
  await writeAudit(idOf(req.user), 'collaborator.invite_revoked', {
    treeId: invite.treeId, ip: req.ip, details: { inviteId: invite.id, email: invite.email },
  });
  emitTreeChanged(invite.treeId, 'invite.revoked', { inviteId: invite.id }, { actorId: idOf(req.user) });
  res.json({ success: true, message: 'Invitation revoked' });
};

exports.previewInvitation = async (req, res) => {
  const invite = await repo.findTreeInvitationByTokenHash(tokenHash(req.params.token));
  if (!invite) throw notFound('This invitation link is invalid');
  if (invite.status !== 'pending') {
    throw conflict(`This invitation has already been ${invite.status}`);
  }
  if (invite.expiresAt && new Date(invite.expiresAt).getTime() < Date.now()) {
    throw conflict('This invitation has expired');
  }
  res.json({
    success: true,
    invite: {
      treeId: invite.treeId,
      treeTitle: invite.treeTitle,
      role: invite.role,
      email: invite.email,
      invitedByName: invite.invitedByName || 'A family member',
      message: invite.message,
      expiresAt: invite.expiresAt,
    },
  });
};

exports.acceptInvitation = async (req, res) => {
  const invite = await repo.findTreeInvitationByTokenHash(tokenHash(req.params.token));
  if (!invite) throw notFound('This invitation link is invalid');
  if (invite.status !== 'pending') {
    throw conflict(`This invitation has already been ${invite.status}`);
  }
  if (invite.expiresAt && new Date(invite.expiresAt).getTime() < Date.now()) {
    throw conflict('This invitation has expired');
  }
  if (String(req.user.email || '').toLowerCase() !== String(invite.email).toLowerCase()) {
    throw forbidden(`This invitation was sent to ${invite.email}. Sign in with that email to accept it.`);
  }

  const result = await repo.acceptTreeInvitation({
    id: invite.id,
    userId: idOf(req.user),
    permissions: invite.permissions || permissionsForRole(invite.role),
  });
  if (!result.accepted) throw conflict('This invitation is no longer available');

  await writeAudit(idOf(req.user), 'collaborator.joined', {
    treeId: invite.treeId, ip: req.ip, details: { inviteId: invite.id, role: invite.role },
  });
  emitTreeChanged(invite.treeId, 'collaborator.joined', { userId: idOf(req.user), role: invite.role }, { actorId: idOf(req.user) });
  if (invite.invitedBy) {
    emitUserEvent(invite.invitedBy, 'invite.accepted', {
      inviteId: invite.id,
      treeId: invite.treeId,
      treeTitle: invite.treeTitle,
      userName: req.user.name,
    });
    push(invite.invitedBy, 'KinMap invitation accepted', `${req.user.name || 'A family member'} joined ${invite.treeTitle || 'your tree'}`, {
      type: 'invite.accepted', treeId: invite.treeId, inviteId: invite.id,
    });
  }

  res.json({
    success: true,
    treeId: invite.treeId,
    role: invite.role,
    permissions: invite.permissions || permissionsForRole(invite.role),
  });
};

/* ------------------------------------------------------------- collaborators */

exports.listCollaborators = async (req, res) => {
  const tree = await invitationTree(req, req.params.treeId);
  const collaborators = await repo.listTreeCollaborators(tree.id);
  res.json({ success: true, collaborators });
};

function rolePermissionsFromBody(body, fallback = []) {
  if (body.role !== undefined) {
    const role = assertValidRole(body.role);
    return { role, permissions: permissionsForRole(role) };
  }
  if (Array.isArray(body.permissions)) {
    return {
      role: 'custom',
      permissions: [...new Set(body.permissions.map(String).filter((key) => PERMISSIONS.has(key)))],
    };
  }
  return { role: 'custom', permissions: fallback };
}

exports.updateCollaborator = async (req, res) => {
  const tree = await invitationTree(req, req.params.treeId);
  const { userId } = req.params;
  if (userId === idOf(tree.owner)) throw badRequest('The tree owner cannot be reassigned');

  const collaborators = await repo.listTreeCollaborators(tree.id);
  const target = collaborators.find((person) => String(person.id) === String(userId));
  if (!target) throw notFound('Collaborator not found');

  const { role, permissions } = rolePermissionsFromBody(req.body, target.permissions);
  await repo.replaceTreeCollaboratorPermissions({
    treeId: tree.id, userId, permissions, grantedBy: idOf(req.user),
  });
  await writeAudit(idOf(req.user), 'collaborator.updated', {
    treeId: tree.id, ip: req.ip, details: { userId, role },
  });
  emitTreeChanged(tree.id, 'collaborator.updated', { userId, role }, { actorId: idOf(req.user) });
  emitUserEvent(userId, 'collaborator.updated', { treeId: tree.id, treeTitle: tree.title, role });
  push(userId, 'KinMap access updated', `Your role on ${tree.title} is now ${role}`, {
    type: 'collaborator.updated', treeId: tree.id, role,
  });

  res.json({ success: true, collaborator: { ...target, role, permissions } });
};

exports.removeCollaborator = async (req, res) => {
  const tree = await invitationTree(req, req.params.treeId);
  const { userId } = req.params;
  if (userId === idOf(tree.owner)) throw badRequest('The tree owner cannot be removed');

  const collaborators = await repo.listTreeCollaborators(tree.id);
  if (!collaborators.some((person) => String(person.id) === String(userId))) {
    throw notFound('Collaborator not found');
  }
  const result = await repo.removeTreeCollaborator(tree.id, userId);
  if (!result?.removed) throw notFound('Collaborator not found');

  await writeAudit(idOf(req.user), 'collaborator.removed', {
    treeId: tree.id, ip: req.ip, details: { userId },
  });
  revokeTreeAccess(tree.id, userId);
  emitTreeChanged(tree.id, 'collaborator.removed', { userId }, { actorId: idOf(req.user) });
  emitUserEvent(userId, 'collaborator.removed', { treeId: tree.id, treeTitle: tree.title });
  push(userId, 'KinMap access removed', `You no longer have access to ${tree.title}`, {
    type: 'collaborator.removed', treeId: tree.id,
  });

  res.json({ success: true, message: 'Collaborator removed' });
};
