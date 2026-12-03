'use strict';

const { Pool } = require('pg');
const { buildPoolConfig } = require('../lib/config');

function createPool(config) {
  const pool = new Pool(buildPoolConfig(config));
  // An idle client can error (e.g. the database restarts). Log it, don't crash.
  pool.on('error', (err) => console.error('Idle database client error:', err.message));
  return pool;
}

module.exports = { createPool };
