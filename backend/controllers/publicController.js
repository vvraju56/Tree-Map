'use strict';

const repo = require('../repositories/NeonRepository');
const { analyzeRelationship } = require('../utils/relationshipEngine');
const dictionary = require('../utils/kinshipDictionary');
const { toPlain, idOf } = require('../utils/access');
const { writeAudit } = require('../middleware/auth');
const { streamPdf } = require('../utils/exporter');
const { forbidden, notFound, badRequest } = require('../utils/errors');
const { assertShareActive } = require('../services/shareSettings');

async function findPublicTree(slug) {
  const tree = await repo.getTreeBySlug(String(slug || '').trim());
  if (!tree || tree.visibility === 'private') throw notFound('Shared tree not found');
  // 410 before any people/relationship lookup: an expired slug must not leak
  // even filtered data through public reads, exports or relationship search.
  await assertShareActive(tree.id);
  return tree;
}

/** Tree settings are authoritative; a public-share row may refine visibility flags. */
async function publicSettings(tree) {
  const settings = {
    allowDownload: true,
    showPhoto: true,
    showContact: false,
    showBirthDate: true,
    allowPublicRelationshipSearch: true,
    ...(toPlain(tree.settings) || {}),
  };
  const share = await repo.getPublicShare(tree.id);
  if (share) {
    if (share.allowDownload !== undefined) settings.allowDownload = Boolean(share.allowDownload);
    if (share.showPhoto !== undefined) settings.showPhoto = Boolean(share.showPhoto);
    if (share.showContact !== undefined) settings.showContact = Boolean(share.showContact);
  }
  return settings;
}

function resolvePersonId(ref) {
  if (ref === null || ref === undefined) return null;
  if (typeof ref === 'object') return idOf(ref.id || ref._id || ref.personId || ref);
  const text = String(ref).trim();
  return text.includes(':') ? text.split(':').pop() : text;
}

/** Public people never expose search tokens, internal ids' owner, or private fields. */
function filterPerson(raw, settings) {
  const person = toPlain(raw);
  const out = {
    id: String(person._id || person.id),
    treeId: idOf(person.treeId),
    originalName: person.originalName || '',
    nickname: person.nickname || '',
    displayName: person.displayName || '',
    gender: person.gender || null,
    birthOrder: person.birthOrder ?? null,
    position: person.position || { x: 0, y: 0 },
    isUnknown: Boolean(person.isUnknown),
    unknownKind: person.unknownKind || null,
    verified: Boolean(person.verified),
  };
  out.birthDate = settings.showBirthDate ? (person.birthDate || null) : null;
  out.photo = settings.showPhoto ? (person.photo || null) : null;
  out.contact = settings.showContact
    ? { phone: person.contact?.phone || '', email: person.contact?.email || '' }
    : { phone: '', email: '' };
  return out;
}

function filterRelationship(raw) {
  const rel = toPlain(raw);
  return {
    id: String(rel._id || rel.id),
    treeId: idOf(rel.treeId),
    personA: idOf(rel.personA),
    personB: idOf(rel.personB),
    relationshipType: rel.relationshipType,
    parentRole: rel.parentRole || null,
    lineage: rel.lineage || null,
    kind: rel.kind || 'blood',
    verified: Boolean(rel.verified),
    label: rel.label || '',
  };
}

exports.getTree = async (req, res) => {
  const tree = await findPublicTree(req.params.slug);
  const settings = await publicSettings(tree);
  res.json({
    success: true,
    tree: {
      id: String(tree._id),
      title: tree.title,
      description: tree.description || '',
      visibility: tree.visibility,
      settings,
      sourceTreeId: idOf(tree.sourceTreeId),
      theme: tree.theme || 'dark',
      createdAt: tree.createdAt,
      updatedAt: tree.updatedAt,
    },
  });
};

exports.getPeople = async (req, res) => {
  const tree = await findPublicTree(req.params.slug);
  const people = await repo.listPeople(tree.id);
  const settings = await publicSettings(tree);
  res.json({ success: true, people: people.map((p) => filterPerson(p, settings)) });
};

exports.getRelationships = async (req, res) => {
  const tree = await findPublicTree(req.params.slug);
  const relationships = await repo.listRelationships(tree.id);
  res.json({ success: true, relationships: relationships.map(filterRelationship) });
};

/** Read-only PDF export for published trees, gated by the owner's share settings. */
exports.downloadPdf = async (req, res) => {
  const tree = await findPublicTree(req.params.slug);
  const settings = await publicSettings(tree);
  if (!settings.allowDownload) {
    throw forbidden('Downloads are disabled for this shared tree');
  }

  const [rawPeople, rawRelationships] = await Promise.all([
    repo.listPeople(tree.id),
    repo.listRelationships(tree.id),
  ]);
  const people = rawPeople.map((p) => filterPerson(p, settings));
  const relationships = rawRelationships.map(filterRelationship);

  await writeAudit(null, 'tree.downloaded', {
    treeId: tree.id,
    ip: req.ip,
    details: { format: 'pdf', public: true, slug: String(req.params.slug) },
  });
  streamPdf(res, tree, people, relationships, null);
};

exports.analyze = async (req, res) => {
  const tree = await findPublicTree(req.params.slug);
  const settings = await publicSettings(tree);
  if (!settings.allowPublicRelationshipSearch) {
    throw forbidden('Relationship search is disabled for this shared tree');
  }

  const personAId = resolvePersonId(req.query.personA);
  const personBId = resolvePersonId(req.query.personB);
  if (!personAId || !personBId) throw badRequest('personA and personB are required');

  const [rawPeople, rawRelationships] = await Promise.all([
    repo.listPeople(tree.id),
    repo.listRelationships(tree.id),
  ]);
  const people = rawPeople.map((p) => filterPerson(p, settings));
  if (!people.some((p) => p.id === personAId) || !people.some((p) => p.id === personBId)) {
    throw notFound('One or both people were not found in this shared tree');
  }

  const result = analyzeRelationship({
    people,
    relationships: rawRelationships.map(filterRelationship),
    personA: personAId,
    personB: personBId,
    dictionary,
  });
  res.json({ success: true, result });
};
