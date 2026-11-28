'use strict';

const repo = require('../repositories/NeonRepository');
const { assertTreeAccessAsync, assertCanMutateAsync, serializePerson, idOf, toPlain } = require('../utils/access');
const { audit, writeAudit } = require('../middleware/auth');
const { emitTreeChanged } = require('../services/realtime');
const { badRequest, conflict, notFound } = require('../utils/errors');
const firebase = require('../services/firebase');
const {
  parseImageDataUrl, isKinMapPhotoUrl, assertPhotoUrl,
} = require('../utils/imageUpload');
const { notifyTreeParticipants } = require('../services/notifications');
const { preparePersonData, findDuplicatePerson, stripMarkup } = require('../utils/personInput');

/** Best-effort push fan-out after a committed tree edit. Never blocks the write. */
function pushTreeUpdate(req, tree, type, message, data = {}) {
  notifyTreeParticipants(idOf(tree), {
    title: 'Tree updated',
    body: message,
    data: { type, treeId: idOf(tree), ...data },
    eventType: type,
    excludeUserId: idOf(req.user),
  }).catch(() => {});
}

const EDITABLE_FIELDS = [
  'originalName', 'nickname', 'instagramUsername', 'gender', 'birthDate',
  'birthOrder', 'photo', 'notes', 'contact', 'position',
];
const MARKUP_FIELDS = new Set(['originalName', 'nickname', 'notes', 'contact']);

function applyEditableFields(person, body) {
  for (const field of EDITABLE_FIELDS) {
    if (body[field] === undefined) continue;
    if (field === 'photo') person[field] = assertPhotoUrl(body[field], 'photo');
    else person[field] = MARKUP_FIELDS.has(field) ? stripMarkup(body[field]) : body[field];
  }
  if (body.gender !== undefined && !['male', 'female', 'other', null, ''].includes(body.gender)) {
    throw badRequest('Invalid gender value');
  }
  if (body.gender === '') person.gender = null;
  return person;
}

function defaultPosition(index) {
  return { x: 220 + (index % 4) * 260, y: 100 + Math.floor(index / 4) * 180 };
}

exports.listPeople = async (req, res) => {
  const tree = await repo.getTree(req.params.id);
  await assertTreeAccessAsync(req.user, tree);
  const people = await repo.listPeople(idOf(tree));
  res.json({ success: true, people: people.map(serializePerson) });
};

exports.createMember = async (req, res) => {
  const tree = await repo.getTree(req.body.treeId);
  await assertCanMutateAsync(req.user, tree, 'person.create');
  const treeId = idOf(tree);
  const userId = idOf(req.user);
  const body = req.body;

  const hasName = String(body.originalName || '').trim() || String(body.nickname || '').trim();
  if (!hasName) {
    throw badRequest('A name or nickname is required. Unknown people are never created automatically.');
  }

  const existingPeople = await repo.listPeople(treeId);
  const peopleCount = existingPeople.length;
  const basePosition = body.position || defaultPosition(peopleCount);
  const position = {
    x: Number.isFinite(Number(basePosition?.x)) ? Number(basePosition.x) : 0,
    y: Number.isFinite(Number(basePosition?.y)) ? Number(basePosition.y) : 0,
  };

  const personData = applyEditableFields({
    treeId,
    createdBy: userId,
    isUnknown: false,
    unknownKind: null,
    verified: Boolean(body.verified),
  }, body);
  personData.position = position;
  const prepared = preparePersonData(personData);
  if (findDuplicatePerson(existingPeople, prepared)) {
    throw conflict('A person with this name and details already exists in this tree');
  }

  const person = await repo.createPerson(prepared);

  // Parent links are only saved when the admin explicitly supplied an existing
  // person. Missing parent information stays missing — no placeholder is made.
  const relationships = [];
  const parentRefs = [
    { supplied: body.fatherId, role: 'father' },
    { supplied: body.motherId, role: 'mother' },
  ];

  for (const { supplied, role } of parentRefs) {
    if (!supplied) continue;
    const existing = await repo.getPerson(idOf(supplied));
    if (!existing || idOf(existing.treeId) !== treeId) {
      throw badRequest(`${role} does not belong to this tree`);
    }
    const link = await repo.createRelationship({
      treeId,
      personA: idOf(existing),
      personB: idOf(person),
      relationshipType: role,
      parentRole: role,
      lineage: role === 'father' ? 'paternal' : 'maternal',
      kind: 'blood',
      verified: false,
      createdBy: userId,
    });
    if (link) relationships.push(link);
  }

  await writeAudit(userId, 'person.created', { treeId, ip: req.ip, details: { personId: idOf(person) } });
  emitTreeChanged(treeId, 'person.created', { personId: idOf(person) }, { actorId: userId });
  pushTreeUpdate(req, tree, 'person.created', `${req.user.name || 'A family member'} added ${person.originalName || person.nickname || 'a person'} to ${tree.title}`, { personId: idOf(person) });

  res.status(201).json({
    success: true,
    person: serializePerson(person),
    createdParents: [],
    relationships,
  });
};

exports.updateMember = async (req, res) => {
  const person = await repo.getPerson(req.params.id);
  if (!person) throw notFound('Person not found');

  const tree = await repo.getTree(idOf(person.treeId));
  await assertCanMutateAsync(req.user, tree, 'person.edit');
  const treeId = idOf(tree);
  const userId = idOf(req.user);
  const wasUnknown = person.isUnknown;

  const patch = applyEditableFields({}, req.body);
  const gotRealName = String(req.body.originalName || '').trim() || String(req.body.nickname || '').trim();

  let isUnknown = person.isUnknown;
  let unknownKind = person.unknownKind;
  let verified = person.verified;

  if (req.body.isUnknown !== undefined) {
    isUnknown = Boolean(req.body.isUnknown);
    if (!isUnknown) unknownKind = null;
  }
  if (gotRealName && isUnknown) {
    // Identifying a placeholder keeps its id and all existing connections.
    isUnknown = false;
    unknownKind = null;
    if (wasUnknown) verified = true;
  } else if (!gotRealName && !isUnknown) {
    // Still unnamed — keep it as an unknown placeholder rather than losing identity.
    isUnknown = true;
    unknownKind = unknownKind || (wasUnknown ? person.unknownKind : 'Person');
  }
  if (req.body.verified !== undefined) verified = Boolean(req.body.verified);

  if (isUnknown !== person.isUnknown) patch.isUnknown = isUnknown;
  if (unknownKind !== person.unknownKind) patch.unknownKind = unknownKind;
  if (verified !== person.verified) patch.verified = verified;

  // Recompute displayName from the final state (original name primary, nickname secondary).
  const finalPerson = preparePersonData({ ...toPlain(person), ...patch });
  patch.displayName = finalPerson.displayName;
  if (finalPerson.instagramUsername !== person.instagramUsername) {
    patch.instagramUsername = finalPerson.instagramUsername;
  }
  if (finalPerson.unknownKind !== person.unknownKind) patch.unknownKind = finalPerson.unknownKind;
  if (finalPerson.gender !== person.gender) patch.gender = finalPerson.gender;
  if (findDuplicatePerson(await repo.listPeople(treeId), finalPerson, idOf(person))) {
    throw conflict('A person with this name and details already exists in this tree');
  }

  const updated = await repo.updatePerson(idOf(person), patch);
  await writeAudit(userId, 'person.edited', { treeId, ip: req.ip, details: { personId: idOf(person) } });
  emitTreeChanged(treeId, 'person.updated', { personId: idOf(person) }, { actorId: userId });
  pushTreeUpdate(req, tree, 'person.updated', `${req.user.name || 'A family member'} updated a person in ${tree.title}`, { personId: idOf(person) });

  res.json({ success: true, person: serializePerson(updated) });
};

exports.deleteMember = async (req, res) => {
  const person = await repo.getPerson(req.params.id);
  if (!person) throw notFound('Person not found');

  const tree = await repo.getTree(idOf(person.treeId));
  await assertCanMutateAsync(req.user, tree, 'person.delete');
  const treeId = idOf(tree);
  const personId = idOf(person);

  // relationships have ON DELETE CASCADE FKs in Neon, so a single authoritative
  // delete removes the person and every edge atomically and emits one outbox event.
  const affectedRelationships = await repo.relationshipsForPerson(personId);
  await repo.deletePerson(personId);
  await writeAudit(idOf(req.user), 'person.deleted', {
    treeId, ip: req.ip,
    details: { personId, cascadedRelationships: affectedRelationships.length },
  });
  emitTreeChanged(treeId, 'person.deleted', { personId }, { actorId: idOf(req.user) });
  pushTreeUpdate(req, tree, 'person.deleted', `${req.user.name || 'A family member'} removed a person from ${tree.title}`, { personId });

  res.json({ success: true, message: 'Person and their relationships deleted' });
};

/* ------------------------------------------------------------ member photos */

/** POST /api/members/photo — upload before a person is persisted. */
exports.uploadTreePhoto = async (req, res) => {
  const tree = await repo.getTree(idOf(req.body.treeId));
  await assertCanMutateAsync(req.user, tree, 'person.edit');
  const treeId = idOf(tree);
  let image;
  try {
    image = parseImageDataUrl(req.body?.dataUrl);
  } catch (error) {
    throw badRequest(error.message);
  }
  const url = await firebase.uploadPhoto(image.buffer, {
    folder: `trees/${treeId}/people`,
    contentType: image.contentType,
    fileName: `${Date.now()}-${image.extension}`,
  });
  if (!url) {
    return res.status(501).json({
      success: false,
      message: 'Firebase Storage is not configured for this deployment',
    });
  }
  await writeAudit(idOf(req.user), 'person.photo_uploaded', {
    treeId, ip: req.ip, details: { pending: true },
  });
  res.json({ success: true, url });
};

async function loadPhotoTarget(req) {
  const person = await repo.getPerson(req.params.id);
  if (!person) throw notFound('Person not found');
  const tree = await repo.getTree(idOf(person.treeId));
  await assertCanMutateAsync(req.user, tree, 'person.edit');
  return { person, tree, treeId: idOf(tree), personId: idOf(person) };
}

/** POST /api/members/:id/photo — upload a member image to Firebase Storage. */
exports.uploadMemberPhoto = async (req, res) => {
  const { person, tree, treeId, personId } = await loadPhotoTarget(req);
  let image;
  try {
    image = parseImageDataUrl(req.body?.dataUrl);
  } catch (error) {
    throw badRequest(error.message);
  }

  const url = await firebase.uploadPhoto(image.buffer, {
    folder: `trees/${treeId}/people`,
    contentType: image.contentType,
    fileName: `${personId}-${Date.now()}.${image.extension}`,
  });
  if (!url) {
    return res.status(501).json({
      success: false,
      message: 'Firebase Storage is not configured for this deployment',
    });
  }

  const previousUrl = person.photo;
  const updated = await repo.updatePerson(personId, { photo: url });
  if (isKinMapPhotoUrl(previousUrl)) firebase.deletePhoto(previousUrl).catch(() => {});
  await writeAudit(idOf(req.user), 'person.photo_uploaded', {
    treeId, ip: req.ip, details: { personId },
  });
  emitTreeChanged(treeId, 'person.updated', { personId, photo: url }, { actorId: idOf(req.user) });
  pushTreeUpdate(req, tree, 'person.photo_uploaded', `${req.user.name || 'A family member'} updated a photo in ${tree.title}`, { personId });
  res.json({ success: true, url, person: serializePerson(updated) });
};

/** DELETE /api/members/:id/photo — remove the stored photo and its Storage object. */
exports.deleteMemberPhoto = async (req, res) => {
  const { person, tree, treeId, personId } = await loadPhotoTarget(req);
  // Photo removal is a Storage lifecycle operation. Do not mutate the person
  // or write an audit row when Storage cannot actually be used.
  if (!firebase.isStorageConfigured()) {
    return res.status(501).json({
      success: false,
      message: 'Firebase Storage is not configured for this deployment',
    });
  }
  const updated = await repo.updatePerson(personId, { photo: null });
  if (isKinMapPhotoUrl(person.photo)) firebase.deletePhoto(person.photo).catch(() => {});
  await writeAudit(idOf(req.user), 'person.photo_removed', {
    treeId, ip: req.ip, details: { personId },
  });
  emitTreeChanged(treeId, 'person.updated', { personId, photo: null }, { actorId: idOf(req.user) });
  pushTreeUpdate(req, tree, 'person.photo_removed', `${req.user.name || 'A family member'} removed a photo from ${tree.title}`, { personId });
  res.json({ success: true, person: serializePerson(updated) });
};
