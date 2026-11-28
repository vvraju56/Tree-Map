'use strict';

const repo = require('../repositories/NeonRepository');
const { allTerms } = require('../utils/kinshipDictionary');
const { idOf } = require('../utils/access');
const { badRequest, conflict, notFound } = require('../utils/errors');

const EDITABLE = [
  'english', 'tamil', 'tanglish', 'alternatives', 'region',
  'genderRequirement', 'ageRequirement', 'approved',
];

function isDuplicateKey(error) {
  return Boolean(error) && (error.code === 23505 || error.code === '23505');
}

/**
 * Lazily backfill missing keys so an existing database also serves newly added
 * Tamil/Tanglish terminology. Approved admin overrides are never overwritten.
 */
async function ensureSeeded() {
  for (const [key, value] of Object.entries(allTerms)) {
    if (await repo.getLanguageTermByKey(key)) continue;
    try {
      await repo.createLanguageTerm({
        key,
        english: value.english,
        tamil: value.tamil,
        tanglish: value.tanglish,
        alternatives: value.alternatives || [],
        region: value.region || '',
        genderRequirement: value.genderRequirement || '',
        ageRequirement: value.ageRequirement || '',
        approved: true,
      });
    } catch (error) {
      // Another worker may have seeded concurrently; duplicates are harmless.
      if (!isDuplicateKey(error)) throw error;
    }
  }
}

function pickEditable(body) {
  const out = {};
  for (const field of EDITABLE) {
    if (body[field] !== undefined) out[field] = body[field];
  }
  if (out.key !== undefined) out.key = String(out.key).trim().toLowerCase();
  if (out.alternatives !== undefined) {
    out.alternatives = Array.isArray(out.alternatives)
      ? out.alternatives.map(String).slice(0, 50)
      : [];
  }
  return out;
}

// Read routes must never write. Missing-key backfill runs at API startup and
// from the explicit seed script; approved admin overrides are never replaced.
exports.ensureSeeded = ensureSeeded;

exports.listApproved = async (_req, res) => {
  const terms = await repo.listLanguageTerms(true);
  res.json({ success: true, terms });
};

exports.listAll = async (_req, res) => {
  const terms = await repo.listLanguageTerms();
  res.json({ success: true, terms });
};

exports.listPending = async (_req, res) => {
  const terms = (await repo.listLanguageTerms()).filter((term) => !term.approved);
  res.json({ success: true, terms });
};

exports.approveTerm = async (req, res) => {
  const term = await repo.getLanguageTermById(req.params.id);
  if (!term) throw notFound('Dictionary term not found');
  const updated = await repo.updateLanguageTerm(term.id, {
    approved: true,
    reviewedBy: idOf(req.user),
  });
  res.json({ success: true, term: updated });
};

exports.rejectTerm = async (req, res) => {
  const term = await repo.getLanguageTermById(req.params.id);
  if (!term) throw notFound('Dictionary term not found');
  await repo.deleteLanguageTerm(term.id);
  res.json({ success: true, term, message: 'Dictionary term rejected' });
};

exports.createTerm = async (req, res) => {
  const key = String(req.body.key || '').trim().toLowerCase();
  if (!key) throw badRequest('Term key is required');
  if (await repo.getLanguageTermByKey(key)) throw conflict('A dictionary term with this key already exists');

  try {
    const term = await repo.createLanguageTerm({
      ...pickEditable(req.body),
      key,
      // Community/admin submissions enter the approval queue; dictionary seeds
      // bypass this controller and are stored as approved.
      approved: false,
      createdBy: idOf(req.user),
    });
    res.status(201).json({ success: true, term });
  } catch (error) {
    if (isDuplicateKey(error)) throw conflict('A dictionary term with this key already exists');
    throw error;
  }
};

exports.updateTerm = async (req, res) => {
  const term = await repo.getLanguageTermById(req.params.id);
  if (!term) throw notFound('Dictionary term not found');

  const updates = pickEditable(req.body);
  if (updates.key && updates.key !== term.key && (await repo.getLanguageTermByKey(updates.key))) {
    throw conflict('A dictionary term with this key already exists');
  }
  try {
    const updated = await repo.updateLanguageTerm(term.id, updates);
    res.json({ success: true, term: updated });
  } catch (error) {
    if (isDuplicateKey(error)) throw conflict('A dictionary term with this key already exists');
    throw error;
  }
};

exports.deleteTerm = async (req, res) => {
  const term = await repo.getLanguageTermById(req.params.id);
  if (!term) throw notFound('Dictionary term not found');
  await repo.deleteLanguageTerm(term.id);
  res.json({ success: true, message: 'Dictionary term deleted' });
};

module.exports.ensureSeeded = ensureSeeded;
