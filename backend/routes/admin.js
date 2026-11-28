'use strict';

const express = require('express');
const router = express.Router();

const adminController = require('../controllers/adminController');
const dictionaryController = require('../controllers/dictionaryController');
const {
  protect, requireRole, requirePermission, audit,
} = require('../middleware/auth');
const { body, handleValidation } = require('../utils/validate');

router.use(protect);

const BACKUP_CREATE_KEYS = new Set(['treeId']);

/** Only real backup fields are accepted; unknown keys must never be ignored. */
function backupWriteKeys(req, _res, next) {
  const payload = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const unsupported = Object.keys(payload).filter((key) => !BACKUP_CREATE_KEYS.has(key));
  if (unsupported.length) {
    req.validationErrors = Array.isArray(req.validationErrors) ? req.validationErrors : [];
    req.validationErrors.push({
      field: unsupported.join(','),
      message: `Unsupported backup field(s): ${unsupported.join(', ')}`,
    });
  }
  return next();
}

// --- Administrator accounts: main admin only -------------------------------
router.get('/admins', requireRole('main_admin'), adminController.getAdmins);
router.post(
  '/admins',
  requireRole('main_admin'),
  body.requiredString('name'),
  body.requiredEmail('email'),
  body.array('permissions'),
  handleValidation,
  audit('admin.added'),
  adminController.createAdmin
);
router.put(
  '/admins/:id/permissions',
  requireRole('main_admin'),
  body.array('permissions'),
  body.enumValue('status', ['active', 'suspended']),
  handleValidation,
  audit('permission.changed'),
  adminController.updateAdmin
);
router.delete('/admins/:id', requireRole('main_admin'), audit('admin.removed'), adminController.deleteAdmin);

// --- Stats / cross-tree reads / users / audit -------------------------------
router.get('/trees', requirePermission('audit.view'), adminController.getTrees);
router.get('/people', requirePermission('audit.view'), adminController.getPeople);
router.get('/relationships', requirePermission('audit.view'), adminController.getRelationships);
router.get('/stats', requireRole('admin', 'main_admin'), adminController.getStats);
router.get('/users', requireRole('admin', 'main_admin'), adminController.getUsers);
router.put(
  '/users/:id',
  requirePermission('user.manage'),
  body.optionalString('name'),
  body.email('email'),
  body.enumValue('status', ['active', 'suspended']),
  body.enumValue('role', ['user', 'admin', 'main_admin']),
  handleValidation,
  audit('user.updated'),
  adminController.updateUser
);
router.delete('/users/:id', requireRole('main_admin'), audit('user.deleted'), adminController.deleteUser);
router.post(
  '/announcements',
  requireRole('admin', 'main_admin'),
  body.requiredString('title').max(200),
  body.requiredString('body').max(4000),
  body.createCheck(
    'audience',
    (v) => v && typeof v === 'object' && !Array.isArray(v),
    'audience must be an object',
    { optional: true }
  ),
  handleValidation,
  audit('announcement.created'),
  adminController.createAnnouncement
);
router.get('/announcements', requireRole('admin', 'main_admin'), adminController.listAnnouncements);
router.post(
  '/backups',
  requirePermission('settings.manage'),
  backupWriteKeys,
  body.requiredObjectId('treeId'),
  handleValidation,
  adminController.createBackup
);
router.get('/backups', requirePermission('settings.manage'), adminController.listBackups);
router.get('/backups/:treeId/archive', requirePermission('settings.manage'), adminController.readBackup);
router.get('/sync/failures', requirePermission('settings.manage'), adminController.listSyncFailures);
router.post(
  '/sync/requeue',
  requirePermission('settings.manage'),
  body.optionalString('eventId'),
  body.number('limit').custom((v) => v >= 1 && v <= 500, 'limit must be between 1 and 500'),
  handleValidation,
  adminController.requeueSyncFailures
);
router.get('/import-history', requirePermission('audit.view'), adminController.getImportHistory);
router.get('/export-history', requirePermission('audit.view'), adminController.getExportHistory);
router.get('/activity-logs', requirePermission('audit.view'), adminController.getActivityLogs);

// --- Global settings / ownership -------------------------------------------
router.get('/settings', requirePermission('settings.manage'), adminController.getSettings);
router.put(
  '/settings',
  requirePermission('settings.manage'),
  body.createCheck('settings', (v) => v && typeof v === 'object' && !Array.isArray(v), 'settings must be an object'),
  handleValidation,
  adminController.updateSettings
);
router.put(
  '/transfer-ownership',
  requireRole('admin', 'main_admin'),
  body.requiredObjectId('treeId'),
  body.requiredObjectId('newOwnerId'),
  handleValidation,
  audit('tree.ownership_transferred'),
  adminController.transferOwnership
);

// --- Dictionary management --------------------------------------------------
router.get('/dictionary', requirePermission('dictionary.manage'), dictionaryController.listAll);
router.get('/dictionary/pending', requirePermission('dictionary.manage'), dictionaryController.listPending);
router.post('/dictionary/:id/approve', requirePermission('dictionary.manage'), audit('dictionary.approved'), dictionaryController.approveTerm);
router.post('/dictionary/:id/reject', requirePermission('dictionary.manage'), audit('dictionary.rejected'), dictionaryController.rejectTerm);
router.post(
  '/dictionary',
  requirePermission('dictionary.manage'),
  body.requiredString('key'),
  body.requiredString('english'),
  body.requiredString('tamil'),
  body.requiredString('tanglish'),
  handleValidation,
  audit('dictionary.created'),
  dictionaryController.createTerm
);
router.put(
  '/dictionary/:id',
  requirePermission('dictionary.manage'),
  audit('dictionary.updated'),
  dictionaryController.updateTerm
);
router.delete(
  '/dictionary/:id',
  requirePermission('dictionary.manage'),
  audit('dictionary.deleted'),
  dictionaryController.deleteTerm
);

module.exports = router;
