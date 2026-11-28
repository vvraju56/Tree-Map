'use strict';

const express = require('express');
const router = express.Router();

const treeController = require('../controllers/treeController');
const memberController = require('../controllers/memberController');
const relationshipController = require('../controllers/relationshipController');
const exportController = require('../controllers/exportController');
const treeLinkController = require('../controllers/treeLinkController');
const { protect, requirePermission, audit } = require('../middleware/auth');
const multipartImport = require('../middleware/multipartImport');
const { shareLimiter, importLimiter } = require('../middleware/rateLimits');
const { isValidPhotoUrl } = require('../utils/imageUpload');
const { body, handleValidation } = require('../utils/validate');

const VISIBILITIES = ['public', 'unlisted', 'private'];
const PHOTO_MESSAGE = 'people[].photo must be an HTTP(S) URL or empty; inline base64 is not stored';
const validBulkPhotos = (people) => !Array.isArray(people) || people.every((person) =>
  isValidPhotoUrl(person?.photo) && isValidPhotoUrl(person?.photoUrl));

router.use(protect);

// --- Import routes MUST precede /:id ---------------------------------------
router.post(
  '/import/preview',
  importLimiter,
  requirePermission('tree.upload'),
  multipartImport,
  body.createCheck('payload', (v) => v && typeof v === 'object' && !Array.isArray(v), 'payload must be an object'),
  body.optionalString('title').max(150),
  body.optionalString('filename').max(255),
  handleValidation,
  treeController.importPreview
);
router.post(
  '/import',
  importLimiter,
  requirePermission('tree.upload'),
  multipartImport,
  body.createCheck('payload', (v) => v && typeof v === 'object' && !Array.isArray(v), 'payload must be an object'),
  body.optionalString('title').max(150),
  body.optionalString('filename').max(255),
  handleValidation,
  treeController.importTree
);

// --- Explicit cross-tree links (must precede /:id) --------------------------
router.get('/:id/links', treeLinkController.list);
router.post(
  '/:id/links',
  requirePermission('tree.publish'),
  body.requiredObjectId('treeId'),
  handleValidation,
  treeLinkController.create
);
router.delete('/:id/links/:linkedTreeId', requirePermission('tree.publish'), treeLinkController.remove);

// --- Sharing ----------------------------------------------------------------
router.post(
  '/share/:id',
  shareLimiter,
  requirePermission('tree.publish'),
  body.enumValue('visibility', VISIBILITIES),
  body.optionalString('publicSlug').max(100),
  body.createCheck(
    'settings',
    (v) => v && typeof v === 'object' && !Array.isArray(v),
    'settings must be an object',
    { optional: true }
  ),
  handleValidation,
  treeController.shareTree
);

// --- Export -----------------------------------------------------------------
router.get('/:id/export/pdf', requirePermission('tree.download'), exportController.downloadPdf);
router.get('/:id/export/png', requirePermission('tree.download'), exportController.downloadPng);
router.get('/:id/export', requirePermission('tree.download'), exportController.downloadTree);

// --- Nested reads -----------------------------------------------------------
router.get('/:id/people', memberController.listPeople);
router.get('/:id/relationships', relationshipController.listRelationships);

// --- CRUD -------------------------------------------------------------------
router.get('/', treeController.getTrees);
router.post(
  '/',
  requirePermission('tree.create'),
  body.requiredString('title').max(150),
  body.optionalString('description'),
  handleValidation,
  audit('tree.created'),
  treeController.createTree
);

router.get('/:id', treeController.getTree);
router.put(
  '/:id',
  requirePermission('tree.edit'),
  body.optionalString('title').max(150),
  body.enumValue('visibility', VISIBILITIES),
  body.array('people').custom(validBulkPhotos, PHOTO_MESSAGE),
  body.array('relationships'),
  handleValidation,
  audit('tree.updated'),
  treeController.updateTree
);
router.delete(
  '/:id',
  requirePermission('tree.delete'),
  audit('tree.deleted'),
  treeController.deleteTree
);

module.exports = router;
