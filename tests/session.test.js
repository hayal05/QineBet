'use strict';

// Fake-pool tests of the session logic. The SQL itself was run on a real
// PostgreSQL in the sandbox (see project-status.md), not in this file.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  COOKIE_NAME, SESSION_DAYS, hashToken, readCookie, createSession,
  findUserBySession, destroySession, loadSession,
} = require('../lib/session');

function fakePool(rows = []) {
  const calls = [];
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return { rows, rowCount: rows.length }; } };
}

const GOOD_TOKEN = 'A'.repeat(43);

test('readCookie finds the named cookie among others and ignores bad input', () => {
  assert.equal(readCookie(`a=1; ${COOKIE_NAME}=xyz; b=2`, COOKIE_NAME), 'xyz');
  assert.equal(readCookie('a=1; b=2', COOKIE_NAME), null);
  assert.equal(readCookie(undefined, COOKIE_NAME), null);
  assert.equal(readCookie('=x; novalue', COOKIE_NAME), null);
});

test('hashToken is stable, hex, and not the token', () => {
  assert.equal(hashToken('abc'), hashToken('abc'));
  assert.notEqual(hashToken('abc'), hashToken('abd'));
  assert.match(hashToken('abc'), /^[0-9a-f]{64}$/);
});

test('createSession stores only the hash and expires in 30 days', async () => {
  const pool = fakePool();
  const now = Date.UTC(2026, 0, 1);
  const { token, expiresAt } = await createSession(pool, 7, now);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  const [hash, userId, stored] = [pool.calls[0].params[0], pool.calls[0].params[1], pool.calls[0].params[2]];
  assert.equal(hash, hashToken(token));
  assert.notEqual(hash, token);
  assert.equal(userId, 7);
  assert.equal(stored.getTime() - now, SESSION_DAYS * 24 * 60 * 60 * 1000);
  assert.equal(expiresAt.getTime(), stored.getTime());
  assert.ok(!JSON.stringify(pool.calls).includes(token));
});

test('two sessions get different tokens', async () => {
  const pool = fakePool();
  const a = await createSession(pool, 1);
  const b = await createSession(pool, 1);
  assert.notEqual(a.token, b.token);
});

test('malformed tokens never reach the database', async () => {
  const pool = fakePool([{ id: 1 }]);
  for (const bad of [undefined, null, '', 'short', 'A'.repeat(44), `${'A'.repeat(42)}!`, 123]) {
    assert.equal(await findUserBySession(pool, bad), null);
    await destroySession(pool, bad);
  }
  assert.equal(pool.calls.length, 0);
});

test('findUserBySession looks up by hash and returns the user or null', async () => {
  const found = fakePool([{ id: 5, email: 'a@b.co', display_name: 'A', role: 'member', email_verified_at: null }]);
  assert.equal((await findUserBySession(found, GOOD_TOKEN)).id, 5);
  assert.equal(found.calls[0].params[0], hashToken(GOOD_TOKEN));
  assert.match(found.calls[0].sql, /expires_at > now\(\)/);
  assert.doesNotMatch(found.calls[0].sql, /password_hash/);
  assert.equal(await findUserBySession(fakePool([]), GOOD_TOKEN), null);
});

function runMiddleware(pool, cookie) {
  const req = { headers: cookie ? { cookie } : {} };
  const res = { locals: {} };
  return new Promise((resolve) => loadSession(pool)(req, res, (err) => resolve({ req, res, err })));
}

test('middleware: no cookie means no user and no database query', async () => {
  const pool = fakePool();
  const { req, res, err } = await runMiddleware(pool);
  assert.equal(err, undefined);
  assert.equal(req.user, null);
  assert.equal(res.locals.user, null);
  assert.equal(pool.calls.length, 0);
});

test('middleware: valid cookie sets req.user and res.locals.user', async () => {
  const pool = fakePool([{ id: 9, email: 'x@y.co', display_name: 'X', role: 'member', email_verified_at: null }]);
  const { req, res } = await runMiddleware(pool, `${COOKIE_NAME}=${GOOD_TOKEN}`);
  assert.equal(req.user.id, 9);
  assert.equal(req.sessionToken, GOOD_TOKEN);
  assert.equal(res.locals.user.id, 9);
});

test('middleware: unknown or expired session gives no user', async () => {
  const { req } = await runMiddleware(fakePool([]), `${COOKIE_NAME}=${GOOD_TOKEN}`);
  assert.equal(req.user, null);
  assert.equal(req.sessionToken, null);
});

test('middleware: a database error is passed on, not swallowed', async () => {
  const pool = { query: async () => { throw new Error('db down'); } };
  const { err } = await runMiddleware(pool, `${COOKIE_NAME}=${GOOD_TOKEN}`);
  assert.equal(err.message, 'db down');
});
