'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PURPOSES, TTL_MS, newToken, isToken, hashToken, createEmailToken } = require('../lib/tokens');

function fakePool() {
  const calls = [];
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return { rows: [], rowCount: 0 }; } };
}

test('newToken is 43 url-safe characters and unique', () => {
  const a = newToken();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, newToken());
});

test('isToken accepts only well-formed tokens', () => {
  assert.equal(isToken(newToken()), true);
  for (const bad of [undefined, null, '', 'short', 'A'.repeat(44), `${'A'.repeat(42)}!`, 5, ['A'.repeat(43)]]) {
    assert.equal(isToken(bad), false, String(bad));
  }
});

test('hashToken is a stable 64-character hex digest, different from the token', () => {
  const t = newToken();
  assert.equal(hashToken(t), hashToken(t));
  assert.match(hashToken(t), /^[0-9a-f]{64}$/);
  assert.notEqual(hashToken(t), t);
});

test('purposes and lifetimes: verify 24 hours, reset 1 hour', () => {
  assert.equal(TTL_MS[PURPOSES.VERIFY_EMAIL], 24 * 60 * 60 * 1000);
  assert.equal(TTL_MS[PURPOSES.RESET_PASSWORD], 60 * 60 * 1000);
});

test('createEmailToken removes older unused tokens, stores only the hash, sets the expiry', async () => {
  const pool = fakePool();
  const now = Date.UTC(2026, 0, 1);
  const { token, expiresAt } = await createEmailToken(pool, 7, PURPOSES.VERIFY_EMAIL, now);
  assert.equal(pool.calls.length, 2);
  assert.match(pool.calls[0].sql, /^DELETE FROM email_tokens/);
  assert.match(pool.calls[0].sql, /used_at IS NULL/);
  assert.deepEqual(pool.calls[0].params, [7, 'verify_email']);
  const [hash, userId, purpose, stored] = pool.calls[1].params;
  assert.equal(hash, hashToken(token));
  assert.equal(userId, 7);
  assert.equal(purpose, 'verify_email');
  assert.equal(stored.getTime() - now, TTL_MS.verify_email);
  assert.equal(expiresAt.getTime(), stored.getTime());
  assert.ok(!JSON.stringify(pool.calls).includes(token), 'raw token is never sent to the database');
});

test('an unknown purpose is refused before touching the database', async () => {
  const pool = fakePool();
  await assert.rejects(createEmailToken(pool, 1, 'delete_everything'), /Unknown token purpose/);
  assert.equal(pool.calls.length, 0);
});
