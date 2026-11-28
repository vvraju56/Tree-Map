'use strict';

const express = require('express');
const router = express.Router();

const publicController = require('../controllers/publicController');
const { publicLimiter } = require('../middleware/rateLimits');

// Public routes are strictly read-only, but share slugs are capabilities.
router.use(publicLimiter);
router.get('/trees/:slug', publicController.getTree);
router.get('/trees/:slug/people', publicController.getPeople);
router.get('/trees/:slug/relationships', publicController.getRelationships);
router.get('/trees/:slug/export/pdf', publicController.downloadPdf);
router.get('/trees/:slug/analyze', publicController.analyze);

module.exports = router;
