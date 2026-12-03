'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { checkLogin } = require('../lib/login');
const { findUserForLogin } = require('../db/users');
const { hashPassword } = require('../lib/password');

const CHEAP = { N: 1024, r: 8, p: 1 }; // fast settings for tests; the hash string carries them

function usersPool(users) {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql, params });
      const u = users[params[0]];
      return { rows: u ? [u] : [] };
    },
  };
}

test('findUserForLogin compares emails case-insensitively and returns one row or null', async () => {
  const pool = usersPool({ 'a@example.com': { id: 1, password_hash: 'x' } });
  assert.deepEqual(await findUserForLogin(pool, 'a@example.com'), { id: 1, password_hash: 'x' });
  assert.equal(await findUserForLogin(pool, 'nobody@example.com'), null);
  assert.match(pool.calls[0].sql, /lower\(email\) = lower\(\$1\)/);
});

test('checkLogin returns the user id only for the right password', async () => {
  const pool = usersPool({ 'a@example.com': { id: 5, password_hash: await hashPassword('right password', CHEAP) } });
  assert.equal(await checkLogin(pool, 'a@example.com', 'right password'), 5);
  assert.equal(await checkLogin(pool, 'a@example.com', 'wrong password'), null);
  assert.equal(await checkLogin(pool, 'a@example.com', ''), null);
  assert.equal(await checkLogin(pool, 'a@example.com', 'x'.repeat(200)), null);
});

test('checkLogin gives null for an unknown email, whatever the password', async () => {
  const pool = usersPool({});
  assert.equal(await checkLogin(pool, 'nobody@example.com', 'right password'), null);
  assert.equal(await checkLogin(pool, 'nobody@example.com', ''), null);
  assert.equal(await checkLogin(pool, 'nobody@example.com', 'x'.repeat(200)), null);
});

test('checkLogin treats a damaged stored hash as a failed login, not an error', async () => {
  const pool = usersPool({ 'a@example.com': { id: 5, password_hash: 'not-a-hash' } });
  assert.equal(await checkLogin(pool, 'a@example.com', 'anything'), null);
});

test('the password is never sent to the database', async () => {
  const pool = usersPool({});
  await checkLogin(pool, 'nobody@example.com', 'secret-password-123');
  assert.ok(!JSON.stringify(pool.calls).includes('secret-password-123'));
});
