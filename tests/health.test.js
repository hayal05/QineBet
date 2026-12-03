'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { checkHealth } = require('../lib/health');

const poolReturning = (row) => ({ query: async () => ({ rows: [row] }) });

test('healthy when server encoding is UTF8', async () => {
  const r = await checkHealth(poolReturning({ server_encoding: 'UTF8', client_encoding: 'UTF8' }));
  assert.equal(r.ok, true);
  assert.equal(r.body.status, 'ok');
  assert.equal(r.body.db, 'up');
});

test('unhealthy when server encoding is not UTF8', async () => {
  const r = await checkHealth(poolReturning({ server_encoding: 'SQL_ASCII', client_encoding: 'UTF8' }));
  assert.equal(r.ok, false);
  assert.equal(r.body.status, 'error');
});

test('unhealthy, without leaking details, when the query fails', async () => {
  const pool = { query: async () => { throw new Error('password authentication failed for user "x"'); } };
  const r = await checkHealth(pool);
  assert.equal(r.ok, false);
  assert.deepEqual(r.body, { status: 'error', db: 'down' });
});
