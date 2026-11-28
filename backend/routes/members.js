'use strict';

const express = require('express');
const router = express.Router();

const memberController = require('../controllers/memberController');
const { protect, requirePermission, audit } = require('../middleware/auth');
const { isValidPhotoUrl } = require('../utils/imageUpload');
const { body, handleValidation } = require('../utils/validate');

router.use(protect);

router.post(
  '/',
  requirePermission('person.create'),
  body.requiredObjectId('treeId'),
  body.optionalString('originalName'),
  body.optionalString('nickname'),
  body.optionalString('instagramUsername'),
  body.createCheck(
    'photo',
    isValidPhotoUrl,
    'photo must be an HTTP(S) URL or empty; inline base64 is not stored',
    { optional: true }
  ),
  body.isObjectId('fatherId'),
  body.isObjectId('motherId'),
  body.enumValue('gender', ['male', 'female', 'other', null]),
  body.dateString('birthDate'),
  handleValidation,
  audit('person.created'),
  memberController.createMember
);

router.put(
  '/:id',
  requirePermission('person.edit'),
  body.requiredObjectId('id').in('params'),
  body.optionalString('originalName'),
  body.optionalString('nickname'),
  body.createCheck(
    'photo',
    isValidPhotoUrl,
    'photo must be an HTTP(S) URL or empty; inline base64 is not stored',
    { optional: true }
  ),
  body.enumValue('gender', ['male', 'female', 'other', null]),
  body.dateString('birthDate'),
  handleValidation,
  audit('person.edited'),
  memberController.updateMember
);

router.delete(
  '/:id',
  requirePermission('person.delete'),
  audit('person.deleted'),
  memberController.deleteMember
);

router.post('/photo', requirePermission('person.edit'), memberController.uploadTreePhoto);
router.post('/:id/photo', requirePermission('person.edit'), memberController.uploadMemberPhoto);
router.delete('/:id/photo', requirePermission('person.edit'), memberController.deleteMemberPhoto);

module.exports = router;
