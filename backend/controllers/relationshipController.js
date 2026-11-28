'use strict';

const repo = require('../repositories/NeonRepository');
const { analyzeRelationship } = require('../utils/relationshipEngine');
const dictionary = require('../utils/kinshipDictionary');
const { emitTreeChanged } = require('../services/realtime');
const { notifyTreeParticipants } = require('../services/notifications');
const { assertPhotoUrl } = require('../utils/imageUpload');
const { preparePersonData, findDuplicatePerson } = require('../utils/personInput');
const { RELATION_KEYS, buildPlan, normalizeRelationKey } = require('../utils/explicitRelationshipPlan');
const {
  assertTreeAccessAsync, assertCanMutateAsync, canAccessTreeAsync, idOf, toPlain,
} = require('../utils/access');
const {
  badRequest, conflict, notFound, forbidden,
} = require('../utils/errors');

function resolvePersonRef(ref) {
  if (ref === null || ref === undefined) return null;
  if (typeof ref === 'object') return idOf(ref.id || ref._id || ref.personId || ref);
  const text = String(ref).trim();
  if (text.includes(':')) return text.split(':').pop(); // treeId:personId
  return text;
}

async function loadTreeOrNull(id) {
  if (!id) return null;
  return repo.getTree(String(id));
}

/** Tree ids the caller may read, optionally narrowed to one requested tree. */
async function accessibleTreeIds(user, requestedTreeId) {
  if (requestedTreeId) {
    const tree = await loadTreeOrNull(String(requestedTreeId));
    await assertTreeAccessAsync(user, tree);
    return [tree.id];
  }
  const canSeeAll = user.role === 'main_admin' ||
    (user.role === 'admin' && (user.permissions || []).some((p) => ['audit.view', 'tree.edit'].includes(p)));
  const trees = await repo.listTreesForUser(idOf(user), canSeeAll);
  const allowed = await Promise.all(trees.map(async (tree) => (
    (await canAccessTreeAsync(user, tree)) ? String(tree.id) : null
  )));
  return allowed.filter(Boolean);
}

/* --------------------------------------------------- explicit family additions */

function genderForRelation(relation) {
  return buildPlan(relation)?.personGender || null;
}

function cleanExplicitPerson(input, relation) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const originalName = String(input.originalName || '').trim();
  const nickname = String(input.nickname || '').trim();
  if (!originalName && !nickname) return null;

  const inferredGender = genderForRelation(relation) || null;
  let gender = input.gender === '' ? null : input.gender;
  if (!['male', 'female', 'other', null, undefined].includes(gender)) gender = inferredGender;

  const sourcePosition = input.position;
  const position = sourcePosition && Number.isFinite(Number(sourcePosition.x)) && Number.isFinite(Number(sourcePosition.y))
    ? { x: Number(sourcePosition.x), y: Number(sourcePosition.y) }
    : null;

  return {
    originalName,
    nickname,
    gender,
    birthDate: input.birthDate || null,
    birthOrder: input.birthOrder ?? null,
    instagramUsername: input.instagramUsername || null,
    photo: assertPhotoUrl(input.photo || '', 'photo') || null,
    notes: String(input.notes || '').slice(0, 2000),
    contact: input.contact && typeof input.contact === 'object' ? { ...input.contact } : {},
    ...(position ? { position } : {}),
  };
}

function explicitPersonSpec(value, relation) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.personId || value.id) return { personId: idOf(value.personId || value.id) };
  if (value.recorded === true) return { recorded: true };
  const person = cleanExplicitPerson(value.newPerson || value, relation);
  return person ? { newPerson: person } : null;
}

/** Normalize the ordered anchor people that carry a multi-hop relationship. */
function normalizeExplicitAnchors(value) {
  if (!Array.isArray(value)) return [];
  // Keep positions stable: plan hops refer to anchors by index (father, mother,
  // father's brother, …) so an omitted earlier anchor must not shift later ones.
  return Array.from({ length: 4 }, (_, index) => {
    const item = value[index];
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const spec = explicitPersonSpec(item.person || item.spec || item, null);
    if (!spec) return null;
    return {
      role: String(item.role || '').toLowerCase() || null,
      side: item.side ? String(item.side).toLowerCase() : null,
      gender: item.gender || null,
      spec,
    };
  });
}

function throwExplicitError(result, side) {
  switch (result.error) {
    case 'invalid_subject': throw notFound('The person you selected was not found in this tree');
    case 'invalid_person': throw badRequest('The selected person does not belong to this tree');
    case 'same_person': throw badRequest('Choose two different people');
    case 'side_required': throw badRequest(`Choose whether this is the father’s or mother’s side of the family`);
    case 'name_required': throw badRequest('Enter a name for the new family member');
    case 'duplicate_person': throw conflict('A person with this name and details already exists in this tree');
    case 'duplicate_relationship': throw conflict('This relationship already exists');
    case 'duplicate_spouse': throw conflict('This spouse is already recorded');
    case 'multiple_spouses': throw conflict('KinMap records one spouse per person. Select the recorded spouse or change the existing relationship first.');
    case 'intermediate_required': throw conflict(
      `Select or create the ${side || 'parent'} first. KinMap never invents an unknown person.`
    );
    case 'ambiguous_intermediate': throw conflict(
      `More than one ${side || 'parent'} is recorded. Select the correct one before saving this grandparent.`,
      { details: { candidates: result.candidates || [] } }
    );
    case 'anchor_required': throw conflict(
      `Select or create the ${side || 'required family member'} first. KinMap never invents an unknown person.`
    );
    case 'invalid_anchor': throw badRequest('That anchor cannot be used for this relationship');
    case 'gender_mismatch': throw badRequest('The selected person’s recorded gender does not match this relationship');
    case 'cycle_detected': throw conflict('That relationship would create a parent-child cycle');
    case 'invalid_relation': throw badRequest('That relationship is not supported');
    default: throw badRequest('The relationship could not be saved');
  }
}

exports.addFamilyRelationship = async (req, res) => {
  const tree = await repo.getTree(req.body.treeId);
  await assertCanMutateAsync(req.user, tree, 'relationship.edit');
  const treeId = idOf(tree);
  const userId = idOf(req.user);
  const relation = normalizeRelationKey(req.body.relation || req.body.relationshipType);
  if (!RELATION_KEYS.includes(relation)) throw badRequest('Choose a supported relationship');

  if (relation === 'root') {
    await assertCanMutateAsync(req.user, tree, 'person.create');
    const input = cleanExplicitPerson(req.body.rootPerson || req.body.newPerson || req.body.person, null);
    if (!input) throw badRequest('Enter a name for the first family member');
    const existingPeople = await repo.listPeople(treeId);
    const position = input.position || {
      x: 240 + (existingPeople.length % 4) * 260,
      y: 140 + Math.floor(existingPeople.length / 4) * 180,
    };
    const prepared = preparePersonData({ ...input, position, treeId, createdBy: userId, isUnknown: false, unknownKind: null });
    const duplicate = findDuplicatePerson(existingPeople, prepared);
    if (duplicate) throw conflict('A person with this name and details already exists in this tree');
    const person = await repo.createPerson(prepared);
    emitTreeChanged(treeId, 'person.created', { personId: idOf(person) }, { actorId: userId });
    notifyTreeParticipants(treeId, {
      title: 'Tree updated',
      body: `${req.user.name || 'A family member'} added ${prepared.displayName} to ${tree.title}`,
      data: { type: 'person.created', treeId, personId: idOf(person) },
      eventType: 'person.created',
      excludeUserId: userId,
    }).catch(() => {});
    return res.status(201).json({
      success: true, subject: person, person, createdPeople: [], relationships: [],
    });
  }

  const subjectId = idOf(req.body.subjectId || req.body.personId);
  if (!subjectId) throw badRequest('Select the person this relationship belongs to');
  const subject = await repo.getPerson(subjectId);
  if (!subject || idOf(subject.treeId) !== treeId) {
    throw notFound('The person you selected was not found in this tree');
  }

  const sideInput = String(req.body.relationSide || req.body.side || '').toLowerCase() || null;
  const plan = buildPlan(relation, {
    relationSide: sideInput,
    relationAge: req.body.relationAge,
    subjectGender: subject.gender || null,
  });
  if (!plan) throw badRequest('Choose a supported relationship');
  const side = plan.side;
  if (plan.requiresSide && !['father', 'mother'].includes(side || '')) {
    throw badRequest('Choose whether this is the father’s or mother’s side of the family');
  }

  const anchors = normalizeExplicitAnchors(req.body.anchors);

  // Backward compatibility: the original grandparent flow sent `intermediate`.
  if (plan.group === 'Grandparents' && !anchors[0]) {
    const legacy = explicitPersonSpec(req.body.intermediate, side);
    if (legacy) {
      anchors[0] = { role: 'parent', side, gender: null, spec: legacy };
    } else {
      const recorded = (await repo.listRelationships(treeId)).filter((rel) => (
        String(rel.personB) === subjectId && (String(rel.parentRole) === side || String(rel.relationshipType) === side)
      ));
      if (recorded.length === 1) {
        anchors[0] = { role: 'parent', side, gender: null, spec: { recorded: true } };
      } else if (recorded.length > 1) {
        throw conflict(`More than one ${side || 'parent'} is recorded. Select the correct one before saving this grandparent.`, {
          details: { candidates: recorded },
        });
      } else {
        throw conflict(`Select or create the ${side || 'parent'} first. KinMap never invents an unknown person.`);
      }
    }
  }

  for (let index = 0; index < plan.anchors.length; index += 1) {
    const definition = plan.anchors[index];
    if (definition.required && !anchors[index]) {
      throw conflict(`Select or create the ${definition.label || side || 'required family member'} first. KinMap never invents an unknown person.`);
    }
  }

  const personSpec = explicitPersonSpec(
    req.body.person || req.body.newPerson || req.body.relative, relation
  );
  if (!personSpec) throw badRequest('Select an existing person or enter a name for a new one');
  if (personSpec.personId === subjectId) throw badRequest('Choose two different people');
  const createsPerson = Boolean(personSpec.newPerson || anchors.some((anchor) => anchor.spec.newPerson));
  if (createsPerson) await assertCanMutateAsync(req.user, tree, 'person.create');

  const result = await repo.addExplicitRelationship({
    treeId,
    subjectId,
    relation,
    plan,
    anchors,
    person: personSpec,
    createdBy: userId,
    verified: Boolean(req.body.verified),
  });
  if (result.error) throwExplicitError(result, side);

  emitTreeChanged(treeId, 'relationship.created', {
    relationshipIds: result.relationships.map((rel) => idOf(rel)),
  }, { actorId: userId });
  notifyTreeParticipants(treeId, {
    title: 'Tree updated',
    body: `${req.user.name || 'A family member'} added a ${plan.label || relation} relationship in ${tree.title}`,
    data: { type: 'relationship.created', treeId, personId: idOf(result.person) },
    eventType: 'relationship.created',
    excludeUserId: userId,
  }).catch(() => {});

  return res.status(201).json({
    success: true,
    relation,
    relationLabel: plan.label,
    subject: result.subject,
    person: result.person,
    createdPeople: result.createdPeople,
    relationships: result.relationships,
  });
};

exports.listRelationships = async (req, res) => {
  const tree = await loadTreeOrNull(req.params.id || req.query.treeId);
  await assertTreeAccessAsync(req.user, tree);
  const relationships = await repo.listRelationships(tree.id);
  res.json({ success: true, relationships });
};

exports.createRelationship = async (req, res) => {
  const tree = await repo.getTree(req.body.treeId);
  await assertCanMutateAsync(req.user, tree, 'relationship.edit');

  // Accept both the documented aliases and the legacy personA/personB fields.
  const source = idOf(req.body.source || req.body.sourcePerson || req.body.personA);
  const target = idOf(req.body.target || req.body.targetPerson || req.body.personB);
  if (!source || !target || source === target) {
    throw badRequest('source and target must be two different people');
  }
  const [personA, personB] = await Promise.all([
    repo.getPerson(source),
    repo.getPerson(target),
  ]);
  if (!personA || !personB) throw notFound('One or both people were not found');
  if (String(personA.treeId) !== String(tree.id) || String(personB.treeId) !== String(tree.id)) {
    throw badRequest('Both people must belong to this tree');
  }

  const type = String(req.body.relationType || req.body.relationshipType || 'other').toLowerCase();
  let parentRole = req.body.parentRole || null;
  let lineage = req.body.lineage || null;
  if (!parentRole && type === 'father') parentRole = 'father';
  if (!parentRole && type === 'mother') parentRole = 'mother';
  if (!lineage && parentRole === 'father') lineage = 'paternal';
  if (!lineage && parentRole === 'mother') lineage = 'maternal';

  let kind = req.body.kind;
  if (!kind) {
    if (['husband', 'wife', 'spouse'].includes(type)) kind = 'marriage';
    else if (['father', 'mother', 'parent', 'son', 'daughter', 'brother', 'sister', 'sibling'].includes(type)) kind = 'blood';
    else kind = 'unknown';
  }

  try {
    const relationship = await repo.createRelationship({
      treeId: tree.id,
      personA: source,
      personB: target,
      relationshipType: type,
      parentRole,
      lineage,
      kind,
      verified: Boolean(req.body.verified),
      createdBy: idOf(req.user),
    });
    // The repository uses an idempotent insert; a duplicate resolves to no row.
    if (!relationship) throw conflict('This relationship already exists');
    emitTreeChanged(tree.id, 'relationship.created', { relationshipId: relationship.id }, { actorId: idOf(req.user) });
    notifyTreeParticipants(tree.id, {
      title: 'Tree updated',
      body: `${req.user.name || 'A family member'} added a relationship in ${tree.title}`,
      data: { type: 'relationship.created', treeId: tree.id, relationshipId: relationship.id },
      eventType: 'relationship.created',
      excludeUserId: idOf(req.user),
    }).catch(() => {});
    res.status(201).json({ success: true, relationship });
  } catch (error) {
    if (error.code === 23505 || error.code === '23505') throw conflict('This relationship already exists');
    throw error;
  }
};

exports.deleteRelationship = async (req, res) => {
  const { rows } = await repo.query('SELECT * FROM relationships WHERE id = $1', [req.params.id]);
  const relationship = rows[0];
  if (!relationship) throw notFound('Relationship not found');

  const tree = await repo.getTree(relationship.tree_id);
  await assertCanMutateAsync(req.user, tree, 'relationship.edit');
  await repo.deleteRelationship(req.params.id);
  emitTreeChanged(tree.id, 'relationship.deleted', { relationshipId: req.params.id }, { actorId: idOf(req.user) });
  notifyTreeParticipants(tree.id, {
    title: 'Tree updated',
    body: `${req.user.name || 'A family member'} removed a relationship in ${tree.title}`,
    data: { type: 'relationship.deleted', treeId: tree.id, relationshipId: req.params.id },
    eventType: 'relationship.deleted',
    excludeUserId: idOf(req.user),
  }).catch(() => {});

  res.json({ success: true, message: 'Relationship removed' });
};

/** GET /api/people/search — scoped to trees the caller may read. */
exports.searchPeople = async (req, res) => {
  const rawQuery = String(req.query.q || '').trim().replace(/^@/, '');
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 25);
  if (!rawQuery) return res.json({ success: true, results: [] });

  const treeIds = await accessibleTreeIds(req.user, req.query.treeId);
  if (!treeIds.length) return res.json({ success: true, results: [] });

  const allowed = new Set(treeIds.map(String));
  const people = await repo.searchPeople({ q: rawQuery, includeUnknown: false });
  const results = people
    .filter((person) => allowed.has(String(person.treeId)))
    .slice(0, limit)
    .map((person) => ({
      id: String(person.id),
      displayName: person.displayName,
      originalName: person.originalName || '',
      nickname: person.nickname || '',
      photo: person.photo || null,
      instagramUsername: person.instagramUsername || null,
      treeId: String(person.treeId),
      isUnknown: Boolean(person.isUnknown),
    }));

  // Keep a short search history on the user (non-critical, never fails search).
  try {
    const userId = idOf(req.user);
    const history = await repo.getUserSearchHistory(userId);
    history.unshift({ personId: results[0]?.id || '', name: rawQuery, searchedAt: new Date() });
    await repo.setUserSearchHistory(userId, history.slice(0, 50));
  } catch (_) {
    /* ignore */
  }

  return res.json({ success: true, results });
};

/** Approved admin dictionary entries override code defaults for analysis. */
async function analysisDictionary() {
  const stored = await repo.listLanguageTerms(true);
  const byKey = new Map(stored.map((item) => [String(item.key).toLowerCase(), item]));
  return {
    term(key, overrides = {}) {
      const saved = byKey.get(String(key).toLowerCase()) || {};
      const savedOverrides = {};
      if (saved.english) savedOverrides.english = saved.english;
      if (saved.tamil) savedOverrides.tamil = saved.tamil;
      if (saved.tanglish) savedOverrides.tanglish = saved.tanglish;
      if (saved.alternatives?.length) savedOverrides.alternatives = saved.alternatives;
      return dictionary.term(key, { ...savedOverrides, ...overrides });
    },
  };
}

async function analyzeFor(req) {
  const body = req.body || {};
  const personAId = resolvePersonRef(req.query.personA || body.personA);
  const personBId = resolvePersonRef(req.query.personB || body.personB);
  if (!personAId || !personBId) throw badRequest('personA and personB are required');

  const [personA, personB] = await Promise.all([
    repo.getPerson(personAId),
    repo.getPerson(personBId),
  ]);
  if (!personA || !personB) throw notFound('One or both people were not found');

  const treeIds = new Set([String(personA.treeId), String(personB.treeId)]);
  if (req.query.treeId) treeIds.add(String(req.query.treeId));
  const ids = [...treeIds];
  for (const id of ids) {
    await assertTreeAccessAsync(req.user, await repo.getTree(id));
  }

  // A cross-tree search is only valid when the trees were explicitly linked by
  // an authorised owner/co-owner. Access to both trees alone is not enough.
  if (ids.length > 1) {
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        if (!(await repo.hasTreeLink(ids[i], ids[j]))) {
          throw forbidden('These family trees are not linked. Link them before searching across trees.');
        }
      }
    }
  }

  // Neon is authoritative for the graph; no cache or archive is consulted.
  const [peopleByTree, relationshipsByTree] = await Promise.all([
    Promise.all(ids.map((id) => repo.listPeople(id))),
    Promise.all(ids.map((id) => repo.listRelationships(id))),
  ]);

  const result = analyzeRelationship({
    people: peopleByTree.flat().map(toPlain),
    relationships: relationshipsByTree.flat().map(toPlain),
    personA: personAId,
    personB: personBId,
    dictionary: await analysisDictionary(),
  });

  try {
    await repo.appendCalculationHistory({
      treeId: personA.treeId,
      personA: personAId,
      personB: personBId,
      result,
    });
  } catch (_) {
    /* history is non-critical */
  }

  return result;
}

/** Alias for GET /api/relationships?treeId=… (the canonical list lives under /api/trees). */
exports.listRelationshipsByTree = async (req, res) => {
  if (!req.query.treeId) throw badRequest('treeId is required');
  req.params.id = String(req.query.treeId);
  return exports.listRelationships(req, res);
};

exports.findRelationship = async (req, res) => {
  const result = await analyzeFor(req);
  res.json({ success: true, result });
};

exports.shortestPath = async (req, res) => {
  const result = await analyzeFor(req);
  res.json({ success: true, result });
};

exports.alternatives = async (req, res) => {
  const result = await analyzeFor(req);
  res.json({ success: true, routes: result.additional || [] });
};
