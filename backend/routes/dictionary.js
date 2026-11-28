'use strict';

const express = require('express');
const router = express.Router();

const dictionaryController = require('../controllers/dictionaryController');

// Mounted at /api/public/dictionary — approved terms only, no authentication.
router.get('/', dictionaryController.listApproved);

module.exports = router;
