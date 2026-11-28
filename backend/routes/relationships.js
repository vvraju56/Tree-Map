'use strict';

const express = require('express');
const router = express.Router();

const relationshipController = require('../controllers/relationshipController');
const { RELATION_KEYS, normalizeRelationKey } = require('../utils/explicitRelationshipPlan');
const { protect, requirePermission, audit } = require('../middleware/auth');
const { body, handleValidation } = require('../utils/validate');
const { isValidPhotoUrl } = require('../utils/imageUpload');

const REL_TYPES = [
  'father', 'mother', 'son', 'daughter', 'brother', 'sister',
  'husband', 'wife', 'grandfather', 'grandmother', 'uncle', 'aunt',
  'cousin', 'parent', 'spouse', 'sibling', 'other',
];

router.use(protect);

// Accept documented aliases without weakening the existing source/target contract.
function normalizeRelationshipIds(req, _res, next) {
  if (!req.body?.source && req.body?.sourcePerson) req.body.source = req.body.sourcePerson;
  if (!req.body?.target && req.body?.targetPerson) req.body.target = req.body.targetPerson;
  if (!req.body?.source && req.body?.personA) req.body.source = req.body.personA;
  if (!req.body?.target && req.body?.personB) req.body.target = req.body.personB;
  next();
}

// Explicit, typed family additions. Unlike the legacy create-member path, this
// endpoint never invents an unknown parent: every person is selected or named.
router.post(
  '/add-family',
  requirePermission('relationship.edit'),
  body.requiredObjectId('treeId'),
  body.isObjectId('subjectId'),
  body.createCheck(
    'relation',
    (value) => RELATION_KEYS.includes(normalizeRelationKey(value)),
    'Choose a supported family relationship'
  ),
  body.createCheck(
    'relationSide',
    (value) => ['father', 'mother'].includes(String(value).toLowerCase()),
    'relationSide must be father or mother',
    { optional: true }
  ),
  body.createCheck(
    'relationAge',
    (value) => ['elder', 'younger'].includes(String(value).toLowerCase()),
    'relationAge must be elder or younger',
    { optional: true }
  ),
  body.createCheck('person', (value) => value && typeof value === 'object' && !Array.isArray(value), 'person must be an object', { optional: true }),
  body.createCheck(
    'anchors',
    (value) => Array.isArray(value) && value.length <= 4 && value.every((item) => (
      item === null || (item && typeof item === 'object' && !Array.isArray(item))
    )),
    'anchors must be an array of up to four relationship anchors',
    { optional: true }
  ),
  body.createCheck('intermediate', (value) => value && typeof value === 'object' && !Array.isArray(value), 'intermediate must be an object', { optional: true }),
  body.createCheck('rootPerson', (value) => value && typeof value === 'object' && !Array.isArray(value), 'rootPerson must be an object', { optional: true }),
  body.createCheck(
    'anchors',
    (value) => value.every((item) => {
      const person = item?.newPerson || item?.person?.newPerson || item?.spec?.newPerson;
      return !person?.photo || isValidPhotoUrl(person.photo);
    }),
    'photo must be an HTTP(S) URL or empty; inline base64 is not stored',
    { optional: true }
  ),
  body.createCheck(
    'person.newPerson.photo', isValidPhotoUrl,
    'photo must be an HTTP(S) URL or empty; inline base64 is not stored',
    { optional: true }
  ),
  body.createCheck(
    'intermediate.newPerson.photo', isValidPhotoUrl,
    'photo must be an HTTP(S) URL or empty; inline base64 is not stored',
    { optional: true }
  ),
  body.createCheck(
    'rootPerson.photo', isValidPhotoUrl,
    'photo must be an HTTP(S) URL or empty; inline base64 is not stored',
    { optional: true }
  ),
  body.dateString('person.newPerson.birthDate'),
  body.dateString('intermediate.newPerson.birthDate'),
  body.dateString('rootPerson.birthDate'),
  body.createCheck(
    'anchors',
    (value) => value.every((item) => {
      const person = item?.newPerson || item?.person?.newPerson || item?.spec?.newPerson;
      return !person?.birthDate || /^\d{4}-\d{2}-\d{2}$/.test(String(person.birthDate));
    }),
    'anchor birthDate must be YYYY-MM-DD',
    { optional: true }
  ),
  handleValidation,
  audit('relationship.created'),
  relationshipController.addFamilyRelationship
);

// --- Analysis routes MUST precede /:id -------------------------------------
router.get('/find', relationshipController.findRelationship);
router.get('/shortest-path', relationshipController.shortestPath);
router.get('/alternatives', relationshipController.alternatives);

router.get('/', relationshipController.listRelationshipsByTree);

router.post(
  '/',
  requirePermission('relationship.edit'),
  normalizeRelationshipIds,
  body.requiredObjectId('treeId'),
  body.requiredObjectId('source'),
  body.requiredObjectId('target'),
  body.enumValue('relationType', REL_TYPES),
  body.enumValue('parentRole', ['father', 'mother', null]),
  body.enumValue('lineage', ['paternal', 'maternal', 'other', 'unknown', null]),
  body.enumValue('kind', ['blood', 'marriage', 'adoption', 'step', 'social', 'unknown']),
  handleValidation,
  audit('relationship.added'),
  relationshipController.createRelationship
);

router.delete(
  '/:id',
  requirePermission('relationship.edit'),
  audit('relationship.removed'),
  relationshipController.deleteRelationship
);

module.exports = router;
