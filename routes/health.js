'use strict';

const express = require('express');
const { checkHealth } = require('../lib/health');

function healthRouter(pool) {
  const router = express.Router();
  router.get('/', async (req, res) => {
    const { ok, body } = await checkHealth(pool);
    res.set('Cache-Control', 'no-store').status(ok ? 200 : 503).json(body);
  });
  return router;
}

module.exports = { healthRouter };
