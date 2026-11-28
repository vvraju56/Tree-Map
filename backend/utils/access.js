'use strict';

const repo = require('../repositories/NeonRepository');
const { forbidden, notFound } = require('./errors');

/** All permission keys from contract section 3, plus collaboration grants. */
const PERMISSIONS = new Set([
  'tree.create', 'tree.edit', 'tree.delete', 'tree.publish', 'tree.download', 'tree.upload',
  'tree.view', 'invite.manage',
  'person.create', 'person.edit', 'person.delete', 'relationship.edit', 'unknown.manage',
  'dictionary.manage', 'admin.manage', 'user.manage', 'audit.view', 'settings.manage',
]);

/** Tree-scoped roles offered in the invite flow. */
const COLLABORATOR_ROLES = {
  viewer: {
    label: 'Viewer',
    description: 'Can open the tree and discover relationships.',
    permissions: ['tree.view'],
  },
  editor: {
    label: 'Editor',
    description: 'Can edit people, relationships and layout.',
    permissions: [
      'tree.view', 'tree.edit', 'tree.download',
      'person.create', 'person.edit', 'person.delete',
      'relationship.edit', 'unknown.manage',
    ],
  },
  'co-owner': {
    label: 'Co-owner',
    description: 'Can edit, share, import and invite other collaborators.',
    permissions: [
      'tree.view', 'tree.edit', 'tree.download', 'tree.upload', 'tree.publish',
      'person.create', 'person.edit', 'person.delete',
      'relationship.edit', 'unknown.manage', 'invite.manage',
    ],
  },
};

function permissionsForRole(role) {
  return [...(COLLABORATOR_ROLES[String(role || '').toLowerCase()]?.permissions || COLLABORATOR_ROLES.viewer.permissions)];
}

/** Ordinary account holders can manage their own trees without admin grants. */
const BASE_PERMISSIONS = new Set([
  'tree.create', 'tree.edit', 'tree.delete', 'tree.publish', 'tree.download', 'tree.upload',
  'person.create', 'person.edit', 'person.delete', 'relationship.edit', 'unknown.manage',
]);

const toPlain = (doc) => (doc && typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc });
// Neon returns plain objects carrying both `id` and `_id`; Mongoose documents
// only carry `_id`. Support either shape (and nested references) everywhere.
const idOf = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') {
    if (value._id) return String(value._id);
    if (value.id) return String(value.id);
    return null;
  }
  return String(value);
};

function hasPermission(user, key) {
  if (!user) return false;
  if (user.role === 'main_admin') return true;
  if (BASE_PERMISSIONS.has(key)) return true;
  return Array.isArray(user.permissions) && user.permissions.includes(key);
}

function isAdmin(user) {
  return Boolean(user && (user.role === 'admin' || user.role === 'main_admin'));
}

/** Read access: owner, main admin, or an admin explicitly allowed to audit/edit trees. */
function canAccessTree(user, tree) {
  if (!user || !tree) return false;
  if (user.role === 'main_admin') return true;
  if (idOf(tree.owner) === idOf(user)) return true;
  if (user.role === 'admin' && hasPermission(user, 'audit.view')) return true;
  if (user.role === 'admin' && hasPermission(user, 'tree.edit')) return true;
  return false;
}

function assertTreeAccess(user, tree) {
  if (!tree) throw notFound('Tree not found');
  if (!canAccessTree(user, tree)) throw forbidden('You do not have access to this tree');
  return tree;
}

/** Write access: owner always, main admin always, admin only with the matching grant. */
function assertCanMutate(user, tree, permission = 'tree.edit') {
  if (!tree) throw notFound('Tree not found');
  if (user.role === 'main_admin' || idOf(tree.owner) === idOf(user)) return tree;
  if (user.role === 'admin' && hasPermission(user, 'tree.edit') && hasPermission(user, permission)) return tree;
  throw forbidden('Only the tree owner or an authorised administrator can modify this tree');
}

function assertTreeOwner(user, tree) {
  if (!tree) throw notFound('Tree not found');
  if (user.role === 'main_admin' || idOf(tree.owner) === idOf(user)) return tree;
  throw forbidden('Only the tree owner can perform this action');
}

/* --------------------------------------------------------- collaboration */

function isOwnerOrMainAdmin(user, tree) {
  return Boolean(user && tree && (user.role === 'main_admin' || idOf(tree.owner) === idOf(user)));
}

/**
 * Neon-backed grants for a tree. Owners/main admins need no explicit rows.
 * `tree_members` is deliberately not consulted here: it records person
 * membership (people.tree_id is authoritative), not user authorization.
 */
async function treeGrants(user, tree) {
  if (!user || !tree) return [];
  if (isOwnerOrMainAdmin(user, tree)) return null; // null means unrestricted
  return repo.getTreePermissions(idOf(tree));
}

async function canAccessTreeAsync(user, tree) {
  if (canAccessTree(user, tree)) return true;
  const grants = await treeGrants(user, tree);
  if (grants === null) return true;
  if (!Array.isArray(grants)) return false;
  return grants.some((grant) => (
    idOf(grant.userId) === idOf(user) && ['tree.view', 'tree.edit'].includes(grant.permission)
  ));
}

async function assertTreeAccessAsync(user, tree) {
  if (!tree) throw notFound('Tree not found');
  if (!(await canAccessTreeAsync(user, tree))) {
    throw forbidden('You do not have access to this tree');
  }
  return tree;
}

/**
 * Granular tree-scoped authorization. `tree.edit` implies the person and
 * relationship edit grants so a single Editor role covers the whole canvas.
 */
async function assertTreePermissionAsync(user, tree, permission = 'tree.view') {
  if (!tree) throw notFound('Tree not found');
  if (isOwnerOrMainAdmin(user, tree)) return tree;

  if (user?.role === 'admin' && hasPermission(user, 'tree.edit') && hasPermission(user, permission)) {
    return tree;
  }

  const grants = await repo.getTreePermissions(idOf(tree));
  const held = new Set(grants
    .filter((grant) => idOf(grant.userId) === idOf(user))
    .map((grant) => grant.permission));

  if (held.has(permission)) return tree;
  if (held.has('tree.edit') && /^(person\.|relationship\.|unknown\.)/.test(permission)) return tree;

  throw forbidden(`You do not have “${permission}” access to this tree`);
}

const assertCanMutateAsync = (user, tree, permission = 'tree.edit') =>
  assertTreePermissionAsync(user, tree, permission);

async function assertTreeOwnerAsync(user, tree) {
  if (!tree) throw notFound('Tree not found');
  if (!isOwnerOrMainAdmin(user, tree)) {
    throw forbidden('Only the tree owner or main administrator can perform this action');
  }
  return tree;
}

function serializeUser(user) {
  const raw = toPlain(user);
  return {
    id: String(raw._id || raw.id),
    name: raw.name,
    email: raw.email,
    avatar: raw.avatar || '',
    role: raw.role,
    permissions: Array.isArray(raw.permissions) ? raw.permissions : [],
    status: raw.status,
    language: raw.language || 'all',
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function serializeTreeSummary(tree, counts = {}) {
  const raw = toPlain(tree);
  return {
    id: String(raw._id || raw.id),
    title: raw.title,
    description: raw.description || '',
    visibility: raw.visibility,
    publicSlug: raw.publicSlug || null,
    memberCount: counts.memberCount ?? 0,
    relationshipCount: counts.relationshipCount ?? 0,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    sourceTreeId: idOf(raw.sourceTreeId),
  };
}

function serializeTreeFull(tree, people = [], relationships = []) {
  const raw = toPlain(tree);
  return {
    ...serializeTreeSummary(tree),
    owner: idOf(raw.owner),
    settings: raw.settings || {},
    importedFrom: raw.importedFrom || null,
    theme: raw.theme || 'dark',
    people: people.map(toPlain),
    relationships: relationships.map(toPlain),
  };
}

function serializePerson(person) {
  return toPlain(person);
}

function serializeRelationship(relationship) {
  return toPlain(relationship);
}

module.exports = {
  PERMISSIONS,
  BASE_PERMISSIONS,
  COLLABORATOR_ROLES,
  permissionsForRole,
  hasPermission,
  isAdmin,
  canAccessTree,
  canAccessTreeAsync,
  assertTreeAccess,
  assertTreeAccessAsync,
  assertCanMutate,
  assertCanMutateAsync,
  assertTreeOwner,
  assertTreeOwnerAsync,
  assertTreePermissionAsync,
  serializeUser,
  serializeTreeSummary,
  serializeTreeFull,
  serializePerson,
  serializeRelationship,
  toPlain,
  idOf,
};
