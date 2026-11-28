'use strict';

/**
 * Shared person normalization for explicit member entry.
 *
 * Unknown placeholders are preserved when editing/importing legacy records, but
 * nothing in the normal add flow creates them: every new person must carry a
 * name supplied by an admin.
 */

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

/**
 * Remove HTML/script markup from human-entered text before it reaches Neon.
 * Names and notes are displayed as plain text in the UI, exports and push
 * notifications, so executable markup must never be persisted from input.
 */
function stripMarkup(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(/<\/?[^>]*>/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim();
}

function deriveDisplayName(person) {
  if (person.isUnknown) {
    const kind = String(person.unknownKind || 'Person').replace(/^./, (c) => c.toUpperCase());
    return /^unknown\b/i.test(kind) ? kind : `Unknown ${kind}`;
  }
  const original = String(person.originalName || '').trim();
  const nickname = String(person.nickname || '').trim();
  return original && nickname && normalizeText(original) !== normalizeText(nickname)
    ? `${original} (${nickname})`
    : original || nickname;
}

/** Fill the identity fields that Neon stores and the UI expects. */
function preparePersonData(data) {
  const person = { ...data };
  person.originalName = stripMarkup(person.originalName);
  person.nickname = stripMarkup(person.nickname);
  if (person.notes !== undefined) person.notes = stripMarkup(person.notes);
  if (person.contact !== undefined) person.contact = stripMarkup(person.contact);
  person.isUnknown = Boolean(person.isUnknown);
  if (person.isUnknown && person.unknownKind) {
    person.unknownKind = stripMarkup(person.unknownKind).replace(/^./, (c) => c.toUpperCase());
  }
  if (!person.isUnknown) person.unknownKind = null;
  person.gender = ['male', 'female', 'other'].includes(person.gender) ? person.gender : null;
  person.instagramUsername = normalizeInstagram(person.instagramUsername);
  person.displayName = deriveDisplayName(person);
  if (person.verified === undefined) person.verified = !person.isUnknown;
  return person;
}

/** Block exact duplicate identities in the same tree. Imports are independent. */
function findDuplicatePerson(people, candidate, excludeId = null) {
  if (candidate.isUnknown) return null;
  const name = normalizeText(candidate.displayName);
  if (!name) return null;
  return people.find((existing) => {
    if (existing.isUnknown || String(existing.id || existing._id) === String(excludeId)) return false;
    return normalizeText(existing.displayName || existing.originalName) === name
      && String(existing.birthDate || '') === String(candidate.birthDate || '')
      && String(existing.gender || '') === String(candidate.gender || '');
  }) || null;
}

module.exports = {
  normalizeText,
  normalizeInstagram,
  stripMarkup,
  deriveDisplayName,
  preparePersonData,
  findDuplicatePerson,
};
