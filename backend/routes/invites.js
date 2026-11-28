'use strict';

const express = require('express');
const router = express.Router();

const invitationController = require('../controllers/invitationController');
const { protect } = require('../middleware/auth');
const { inviteLimiter } = require('../middleware/rateLimits');
const { body, handleValidation } = require('../utils/validate');

const ROLES = ['viewer', 'editor', 'co-owner'];

// Capability-token preview/accept plus authenticated invite management.
router.use(inviteLimiter);

// A link preview is public: the signed token itself is the capability.
router.get('/preview/:token', invitationController.previewInvitation);

router.use(protect);

router.post('/accept/:token', invitationController.acceptInvitation);

router.get('/collaborators/:treeId', invitationController.listCollaborators);
router.patch(
  '/collaborators/:treeId/:userId',
  body.requiredObjectId('treeId').in('params'),
  body.requiredObjectId('userId').in('params'),
  body.enumValue('role', ROLES),
  body.array('permissions'),
  handleValidation,
  invitationController.updateCollaborator
);
router.delete('/collaborators/:treeId/:userId', invitationController.removeCollaborator);

router.get('/tree/:treeId', invitationController.listInvitations);
router.post(
  '/tree/:treeId',
  body.requiredEmail('email'),
  body.enumValue('role', ROLES),
  body.optionalString('message'),
  handleValidation,
  invitationController.createInvitation
);
router.delete('/:id', invitationController.revokeInvitation);

module.exports = router;
