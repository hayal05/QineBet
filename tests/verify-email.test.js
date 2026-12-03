'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { verifyEmailWithToken } = require('../db/users');
const { newToken, hashToken } = require('../lib/tokens');

function fakePool(rows) {
  const calls = [];
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return { rows }; } };
}

test('malformed or missing tokens return null without touching the database', async () => {
  const pool = fakePool([{ id: 1 }]);
  for (const bad of [undefined, null, '', 'abc', 'A'.repeat(44), [newToken()], { a: 1 }]) {
    assert.equal(await verifyEmailWithToken(pool, bad), null, String(bad));
  }
  assert.equal(pool.calls.length, 0);
});

test('one statement, keyed by the token hash and the verify_email purpose', async () => {
  const pool = fakePool([{ id: 42 }]);
  const token = newToken();
  assert.equal(await verifyEmailWithToken(pool, token), 42);
  assert.equal(pool.calls.length, 1, 'a single query keeps "use token" and "mark verified" together');
  assert.deepEqual(pool.calls[0].params, [hashToken(token), 'verify_email']);
  assert.ok(!JSON.stringify(pool.calls[0]).includes(token), 'raw token is never sent to the database');
});

test('the statement only accepts unused, unexpired tokens and keeps an earlier verified date', async () => {
  const pool = fakePool([]);
  await verifyEmailWithToken(pool, newToken());
  const { sql } = pool.calls[0];
  assert.match(sql, /used_at IS NULL/);
  assert.match(sql, /expires_at > now\(\)/);
  assert.match(sql, /SET used_at = now\(\)/);
  assert.match(sql, /email_verified_at = COALESCE\(email_verified_at, now\(\)\)/);
});

test('no matching row (unknown, expired, used) returns null', async () => {
  assert.equal(await verifyEmailWithToken(fakePool([]), newToken()), null);
});
