'use strict';

const crypto = require('crypto');
const repo = require('../repositories/NeonRepository');
const {
  assertTreeAccessAsync, assertCanMutateAsync, hasPermission,
  serializeTreeSummary, serializeTreeFull, toPlain, idOf,
} = require('../utils/access');
const { audit, writeAudit } = require('../middleware/auth');
const { emitTreeChanged } = require('../services/realtime');
const { sanitizeImportPayload, previewImport } = require('../utils/exporter');
const { sanitize } = require('../utils/validate');
const { assertPhotoUrl } = require('../utils/imageUpload');
const { stripMarkup } = require('../utils/personInput');
const { HttpError, badRequest, conflict } = require('../utils/errors');
const { notifyUser, notifyTreeParticipants } = require('../services/notifications');
const { parseShareExpiry, setShareExpiry } = require('../services/shareSettings');

const MAX_BULK_PEOPLE = 5000;
const MAX_BULK_RELATIONSHIPS = 20000;

const DEFAULT_SETTINGS = {
  showBirthDate: true,
  showPhoto: true,
  showContact: false,
  allowDownload: true,
  allowPublicRelationshipSearch: true,
};

/* ---------------------------------------------------------- local utilities */

// Keep the historical slug semantics locally (no model statics available).
function slugify(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'family-tree';
}

function makeSlug(title) {
  return `${slugify(title)}-${crypto.randomBytes(3).toString('hex')}`;
}

// Neon stores plain rows, so identity fields that used to be computed by the
// Person model's pre-validate hook are derived here before every insert.
function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeInstagram(value) {
  if (!value) return null;
  return String(value).trim()
    .replace(/^@+/, '')
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
    .replace(/\?.*$/, '')
    .replace(/\/$/, '')
    .toLowerCase() || null;
}

function deriveDisplayName(data) {
  if (data.isUnknown) {
    const kind = String(data.unknownKind || 'Person').replace(/^./, (c) => c.toUpperCase());
    return /^unknown\b/i.test(kind) ? kind : `Unknown ${kind}`;
  }
  const original = String(data.originalName || '').trim();
  const nickname = String(data.nickname || '').trim();
  return original && nickname && normalizeText(original) !== normalizeText(nickname)
    ? `${original} (${nickname})`
    : original || nickname;
}

async function countsForTrees(trees) {
  const entries = await Promise.all(trees.map(async (tree) => {
    const treeId = idOf(tree);
    const [people, relationships] = await Promise.all([
      repo.listPeople(treeId),
      repo.listRelationships(treeId),
    ]);
    return [String(treeId), {
      memberCount: people.length,
      relationshipCount: relationships.length,
    }];
  }));
  return new Map(entries);
}

function personDocFromInput(input, treeId, userId) {
  const raw = toPlain(input);
  const suppliedId = idOf(raw._id !== undefined ? raw._id : raw.id);
  const doc = {
    id: suppliedId || repo.newId(),
    treeId,
    createdBy: userId || null,
    verified: false,
  };

  const fields = [
    'originalName', 'nickname', 'instagramUsername', 'gender', 'birthDate',
    'birthOrder', 'photo', 'notes', 'contact', 'position', 'isUnknown',
    'unknownKind', 'verified',
  ];
  for (const field of fields) {
    if (raw[field] !== undefined && raw[field] !== null) doc[field] = raw[field];
  }
  if (doc.photo !== undefined) doc.photo = assertPhotoUrl(doc.photo, 'photo');
  if (doc.photo === undefined && raw.photoUrl !== undefined) {
    doc.photo = assertPhotoUrl(raw.photoUrl, 'photoUrl');
  }
  // Legacy editor payloads used `name` instead of `originalName`.
  if (!doc.originalName && raw.name) doc.originalName = raw.name;

  // Imported .kinmap files are untrusted: strip executable markup from the
  // same human-readable fields the member path sanitizes before persisting.
  doc.originalName = stripMarkup(String(doc.originalName || '').trim());
  doc.nickname = stripMarkup(String(doc.nickname || '').trim());
  if (typeof doc.notes === 'string') doc.notes = stripMarkup(doc.notes);
  if (doc.contact && typeof doc.contact === 'object' && !Array.isArray(doc.contact)) {
    doc.contact = Object.fromEntries(Object.entries(doc.contact)
      .map(([key, value]) => [key, typeof value === 'string' ? stripMarkup(value) : value]));
  }
  doc.isUnknown = Boolean(doc.isUnknown);
  doc.verified = Boolean(doc.verified);
  if (doc.isUnknown && doc.unknownKind) {
    doc.unknownKind = String(doc.unknownKind).replace(/^./, (c) => c.toUpperCase());
  }
  if (!doc.isUnknown && !doc.originalName && !doc.nickname) {
    throw badRequest('Every person needs an originalName or nickname');
  }
  doc.instagramUsername = normalizeInstagram(doc.instagramUsername);
  if (!['male', 'female', 'other', null, undefined].includes(doc.gender)) doc.gender = null;
  if (doc.gender === undefined) doc.gender = null;
  doc.displayName = deriveDisplayName(doc);
  return doc;
}

function relationshipDocFromInput(input, treeId, userId, allowedIds) {
  const raw = toPlain(input);
  const a = idOf(raw.personA !== undefined ? raw.personA : raw.source);
  const b = idOf(raw.personB !== undefined ? raw.personB : raw.target);
  if (!allowedIds.has(a) || !allowedIds.has(b) || a === b) return null;

  const suppliedId = idOf(raw._id !== undefined ? raw._id : raw.id);
  const doc = { id: suppliedId || repo.newId(), treeId, personA: a, personB: b, createdBy: userId || null };
  for (const field of ['relationshipType', 'parentRole', 'lineage', 'kind', 'verified']) {
    if (raw[field] !== undefined) doc[field] = raw[field];
  }
  if (raw.relationType && !doc.relationshipType) doc.relationshipType = raw.relationType;
  return doc;
}

/* ----------------------------------------------------------------- handlers */

exports.getTrees = async (req, res) => {
  const user = req.user;
  const userId = idOf(user);
  const canSeeAll = user.role === 'main_admin' ||
    (user.role === 'admin' && (hasPermission(user, 'audit.view') || hasPermission(user, 'tree.edit')));
  const trees = await repo.listTreesForUser(userId, canSeeAll);
  const counts = await countsForTrees(trees);
  res.json({
    success: true,
    trees: trees.map((tree) => serializeTreeSummary(tree, counts.get(String(idOf(tree))) || {})),
  });
};

exports.createTree = async (req, res) => {
  const userId = idOf(req.user);
  const tree = await repo.createTree({
    title: String(req.body.title).trim(),
    description: String(req.body.description || '').trim(),
    ownerId: userId,
    visibility: req.body.visibility || 'private',
    settings: { ...DEFAULT_SETTINGS, ...sanitize(req.body.settings || {}) },
  });
  await writeAudit(userId, 'tree.created', {
    treeId: idOf(tree), ip: req.ip, details: { title: tree.title },
  });
  res.status(201).json({ success: true, tree: serializeTreeSummary(tree) });
};

exports.getTree = async (req, res) => {
  const tree = await repo.getTree(req.params.id);
  await assertTreeAccessAsync(req.user, tree);
  const treeId = idOf(tree);
  const [people, relationships, grants] = await Promise.all([
    repo.listPeople(treeId),
    repo.listRelationships(treeId),
    repo.getTreePermissions(treeId),
  ]);
  const viewerPermissions = grants
    .filter((grant) => idOf(grant.userId) === idOf(req.user))
    .map((grant) => grant.permission);
  res.json({
    success: true,
    tree: {
      ...serializeTreeFull(tree, people, relationships),
      // Only the caller's own tree-scoped grants are exposed to the client.
      permissions: viewerPermissions,
    },
  });
};

exports.updateTree = async (req, res) => {
  const tree = await repo.getTree(req.params.id);
  await assertCanMutateAsync(req.user, tree, 'tree.edit');
  const treeId = idOf(tree);
  const userId = idOf(req.user);

  const patch = {};
  if (req.body.title !== undefined) patch.title = String(req.body.title).trim();
  if (req.body.description !== undefined) patch.description = String(req.body.description || '').trim();
  if (req.body.visibility !== undefined) patch.visibility = req.body.visibility;
  if (req.body.publicSlug !== undefined) {
    patch.publicSlug = req.body.publicSlug ? String(req.body.publicSlug).trim() : null;
  }
  if (req.body.settings && typeof req.body.settings === 'object') {
    patch.settings = { ...toPlain(tree.settings), ...sanitize(req.body.settings) };
  }
  await repo.updateTree(treeId, patch);

  if (Array.isArray(req.body.people) || Array.isArray(req.body.relationships)) {
    const incomingPeople = Array.isArray(req.body.people)
      ? req.body.people
      : await repo.listPeople(treeId);
    const incomingRelationships = Array.isArray(req.body.relationships)
      ? req.body.relationships
      : await repo.listRelationships(treeId);

    if (incomingPeople.length > MAX_BULK_PEOPLE) throw badRequest(`Too many people (max ${MAX_BULK_PEOPLE})`);
    if (incomingRelationships.length > MAX_BULK_RELATIONSHIPS) {
      throw badRequest(`Too many relationships (max ${MAX_BULK_RELATIONSHIPS})`);
    }

    const personDocs = incomingPeople.map((person) => personDocFromInput(person, treeId, userId));
    const ids = new Set(personDocs.map((doc) => String(doc.id)));
    if (ids.size !== personDocs.length) throw conflict('Duplicate person ids in saved tree');
    const relationshipDocs = incomingRelationships
      .map((rel) => relationshipDocFromInput(rel, treeId, userId, ids))
      .filter(Boolean);

    // Each repository call is a Neon transaction; no Mongoose session fallback.
    await repo.bulkReplacePeople(treeId, personDocs);
    await repo.bulkReplaceRelationships(treeId, relationshipDocs);
    await writeAudit(userId, 'tree.autosaved', {
      treeId, ip: req.ip,
      details: { people: personDocs.length, relationships: relationshipDocs.length },
    });
  } else {
    await writeAudit(userId, 'tree.updated', { treeId, ip: req.ip, details: patch });
  }

  const bundle = await repo.getTreeBundle(treeId);
  emitTreeChanged(treeId, 'tree.updated', { source: 'autosave' }, { actorId: userId });
  if (!Array.isArray(req.body.people) && !Array.isArray(req.body.relationships)) {
    notifyTreeParticipants(treeId, {
      title: 'Tree updated',
      body: `${req.user.name || 'A family member'} updated ${bundle.tree.title}`,
      data: { type: 'tree.updated', treeId },
      eventType: 'tree.updated',
      excludeUserId: userId,
    }).catch(() => {});
  }
  res.json({
    success: true,
    tree: serializeTreeFull(bundle.tree, bundle.people, bundle.relationships),
  });
};

exports.deleteTree = async (req, res) => {
  const tree = await repo.getTree(req.params.id);
  await assertCanMutateAsync(req.user, tree, 'tree.delete');
  const treeId = idOf(tree);
  await repo.deleteTree(treeId); // SQL cascade removes people and relationships
  emitTreeChanged(treeId, 'tree.deleted', {}, { actorId: idOf(req.user) });
  await writeAudit(idOf(req.user), 'tree.deleted', { treeId, ip: req.ip });
  res.json({ success: true, message: 'Tree and all its data deleted' });
};

exports.shareTree = async (req, res) => {
  const tree = await repo.getTree(req.params.id);
  await assertCanMutateAsync(req.user, tree, 'tree.publish');
  const treeId = idOf(tree);
  const userId = idOf(req.user);

  const visibility = req.body.visibility !== undefined ? req.body.visibility : tree.visibility;
  const settings = req.body.settings && typeof req.body.settings === 'object'
    ? { ...toPlain(tree.settings), ...sanitize(req.body.settings) }
    : toPlain(tree.settings);
  // Expiry belongs to public_shares.expires_at, not family_trees.settings.
  delete settings.expiresAt;

  // Validate before any write so a bad/past value cannot leave a half-updated
  // share behind. `null` clears an existing expiry; omitted keeps it.
  const expiresAtInput = parseShareExpiry(req.body.expiresAt);

  let slug = tree.publicSlug || null;
  if (req.body.publicSlug) slug = slugify(req.body.publicSlug);
  else if (!slug && visibility !== 'private') slug = makeSlug(tree.title);

  const updated = await repo.setTreeShare(treeId, { visibility, slug, settings });
  let expiresAt = null;
  if (slug) {
    if (expiresAtInput !== undefined) {
      expiresAt = (await setShareExpiry(treeId, expiresAtInput, updated.version)).expiresAt;
    } else {
      expiresAt = (await repo.getPublicShare(treeId))?.expiresAt || null;
    }
  }

  const base = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
  const url = visibility === 'private'
    ? null
    : (updated.publicSlug ? `${base}/shared/${updated.publicSlug}` : null);

  await writeAudit(userId, visibility === 'private' ? 'tree.unpublished' : 'tree.published', {
    treeId, ip: req.ip, details: { visibility, publicSlug: updated.publicSlug, expiresAt },
  });
  emitTreeChanged(treeId, 'tree.sharing', { visibility }, { actorId: userId });
  notifyTreeParticipants(treeId, {
    title: 'Sharing updated',
    body: `${req.user.name || 'A family member'} changed ${tree.title} to ${visibility}`,
    data: { type: 'tree.sharing', treeId, visibility },
    eventType: 'tree.sharing',
    excludeUserId: userId,
  }).catch(() => {});

  res.json({
    success: true,
    tree: { ...serializeTreeSummary(updated), shareExpiresAt: expiresAt },
    url,
    expiresAt,
  });
};

exports.importPreview = async (req, res) => {
  const preview = previewImport(req.body.payload);
  res.json({ success: true, preview });
};

exports.importTree = async (req, res) => {
  let data;
  try {
    data = sanitizeImportPayload(req.body.payload);
  } catch (error) {
    // Validation failures in sanitizeImportPayload are plain Errors. Map only
    // those known validation messages to 400; genuine internal errors stay 500.
    if (error instanceof HttpError) throw error;
    if (/Unsupported import format|schemaVersion|people|relationships|Invalid|must be/i.test(String(error?.message || ''))) {
      throw badRequest(error.message);
    }
    throw error;
  }
  const userId = idOf(req.user);
  const title = req.body.title
    ? String(req.body.title).trim()
    : `${data.tree.title} (Imported)`;

  const tree = await repo.createTree({
    title,
    description: data.tree.description,
    ownerId: userId,
    visibility: data.tree.visibility || 'private',
    settings: { ...DEFAULT_SETTINGS, ...(data.tree.settings || {}) },
    sourceTreeId: data.tree.sourceTreeId || null,
    importedFrom: data.tree.importedFrom || null,
  });
  const treeId = idOf(tree);

  const idMap = new Map();
  const people = data.people.map((person) => {
    const id = repo.newId();
    idMap.set(person.sourceId, id);
    return personDocFromInput({ ...person, id }, treeId, userId);
  });

  const relationships = data.relationships.map((rel) => {
    const personA = idMap.get(rel.personA);
    const personB = idMap.get(rel.personB);
    if (!personA || !personB || personA === personB) return null;
    return {
      id: repo.newId(),
      treeId,
      personA,
      personB,
      relationshipType: rel.relationshipType,
      parentRole: rel.parentRole,
      lineage: rel.lineage,
      kind: rel.kind,
      verified: rel.verified,
      createdBy: userId,
    };
  }).filter(Boolean);

  if (people.length) await repo.createPeople(people);
  if (relationships.length) await repo.createRelationships(relationships);

  const bundle = await repo.getTreeBundle(treeId);
  await repo.appendImportHistory({
    userId,
    treeId,
    sourceTreeId: data.tree.sourceTreeId || null,
    filename: req.body.filename || 'import.kinmap',
    version: bundle.tree.version,
    summary: {
      people: people.length,
      relationships: relationships.length,
      sourceTreeId: data.tree.sourceTreeId || null,
    },
    // Stored only in the outbox event, never in the authoritative history row.
    payload: {
      tree: data.tree,
      people,
      relationships,
      summary: {
        people: people.length,
        relationships: relationships.length,
        sourceTreeId: data.tree.sourceTreeId || null,
      },
    },
  });

  await writeAudit(userId, 'tree.imported', {
    treeId, ip: req.ip,
    details: {
      people: people.length,
      relationships: relationships.length,
      sourceTreeId: data.tree.sourceTreeId || null,
    },
  });

  notifyUser(userId, {
    title: 'Import complete',
    body: `${people.length} people and ${relationships.length} relationships were imported into ${title}`,
    data: { type: 'tree.imported', treeId },
    eventType: 'tree.imported',
  }).catch(() => {});

  res.status(201).json({
    success: true,
    tree: serializeTreeFull(bundle.tree, bundle.people, bundle.relationships),
  });
};
