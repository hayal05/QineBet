'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resetPasswordWithToken } = require('../db/users');
const { newToken, hashToken } = require('../lib/tokens');

function fakePool(rows = []) {
  const calls = [];
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return { rows }; } };
}

test('malformed or missing tokens return null without touching the database', async () => {
  const pool = fakePool([{ id: 1 }]);
  for (const bad of [undefined, null, '', 'abc', 42, {}, ['x'], 'x'.repeat(44)]) {
    assert.equal(await resetPasswordWithToken(pool, bad, 'hash'), null);
  }
  assert.equal(pool.calls.length, 0);
});

test('one statement, keyed by the token hash and the reset_password purpose', async () => {
  const pool = fakePool([{ id: '9' }]);
  const token = newToken();
  assert.equal(await resetPasswordWithToken(pool, token, 'new-hash'), '9');
  assert.equal(pool.calls.length, 1);
  assert.deepEqual(pool.calls[0].params, [hashToken(token), 'reset_password', 'new-hash']);
  assert.ok(!JSON.stringify(pool.calls).includes(token), 'raw token never reaches the database');
});

test('the statement uses the token, sets the password and ends all sessions of that user', async () => {
  const pool = fakePool([{ id: 1 }]);
  await resetPasswordWithToken(pool, newToken(), 'h');
  const { sql } = pool.calls[0];
  assert.match(sql, /UPDATE email_tokens SET used_at = now\(\)/);
  assert.match(sql, /used_at IS NULL AND expires_at > now\(\)/);
  assert.match(sql, /UPDATE users SET password_hash = \$3/);
  assert.match(sql, /DELETE FROM sessions WHERE user_id IN \(SELECT id FROM changed\)/);
});

test('no matching row (unknown, expired, used) returns null', async () => {
  assert.equal(await resetPasswordWithToken(fakePool([]), newToken(), 'h'), null);
});
