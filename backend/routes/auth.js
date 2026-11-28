'use strict';

const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { protect } = require('../middleware/auth');
const { body, handleValidation } = require('../utils/validate');

router.post(
  '/register',
  body.requiredString('name').min(2).max(100),
  body.requiredEmail('email'),
  body.requiredString('password').min(6).max(128),
  handleValidation,
  authController.register
);

router.post(
  '/login',
  body.requiredEmail('email'),
  body.requiredString('password'),
  handleValidation,
  authController.login
);

router.post(
  '/firebase',
  body.requiredString('idToken').min(10),
  handleValidation,
  authController.firebaseLogin
);

router.get('/me', protect, authController.me);
router.put('/me', protect, authController.updateMe);
router.put('/settings', protect, authController.updateSettings);
router.post('/fcm-token', protect, authController.registerFcmToken);
router.post('/photo', protect, authController.uploadPhoto);
router.post(
  '/password',
  protect,
  body.requiredString('currentPassword'),
  body.requiredString('newPassword').min(8).max(128),
  handleValidation,
  authController.changePassword
);
router.post('/logout', protect, authController.logout);

module.exports = router;
