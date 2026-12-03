'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { requireLogin, requireVerified } = require('../lib/guards');
const { t } = require('../lib/strings');

// Fake request, response and next. `out` records what the guard did.
function run(guard, user) {
  const out = { nextCalls: 0, redirect: null, status: null, render: null, headers: {} };
  const res = {
    locals: { t },
    set(name, value) { out.headers[name] = value; return this; },
    status(code) { out.status = code; return this; },
    redirect(code, location) { out.redirect = [code, location]; },
    render(view, data) { out.render = [view, data]; },
  };
  guard({ user }, res, () => { out.nextCalls += 1; });
  return out;
}

const unverified = { id: 1, email: 'a@example.com', email_verified_at: null };
const verified = { id: 2, email: 'b@example.com', email_verified_at: new Date('2026-01-01') };

test('requireLogin: signed out is redirected to /login and the route does not run', () => {
  for (const user of [null, undefined]) {
    const out = run(requireLogin, user);
    assert.deepEqual(out.redirect, [303, '/login']);
    assert.equal(out.nextCalls, 0);
  }
});

test('requireLogin: any signed-in person, verified or not, goes on to the route', () => {
  for (const user of [unverified, verified]) {
    const out = run(requireLogin, user);
    assert.equal(out.nextCalls, 1);
    assert.equal(out.redirect, null);
    assert.equal(out.render, null);
  }
});

test('requireVerified: signed out is redirected to /login, not shown the 403 page', () => {
  const out = run(requireVerified, null);
  assert.deepEqual(out.redirect, [303, '/login']);
  assert.equal(out.render, null);
  assert.equal(out.nextCalls, 0);
});

test('requireVerified: signed in but unconfirmed gets the 403 page and the route does not run', () => {
  for (const email_verified_at of [null, undefined]) {
    const out = run(requireVerified, { ...unverified, email_verified_at });
    assert.equal(out.status, 403);
    assert.equal(out.render[0], 'pages/verify-required');
    assert.equal(out.render[1].title, 'Confirm your email first');
    assert.equal(out.render[1].noindex, true);
    assert.equal(out.headers['Cache-Control'], 'no-store');
    assert.equal(out.nextCalls, 0);
    assert.equal(out.redirect, null);
  }
});

test('requireVerified: a confirmed person goes on to the route', () => {
  const out = run(requireVerified, verified);
  assert.equal(out.nextCalls, 1);
  assert.equal(out.status, null);
  assert.equal(out.render, null);
  assert.equal(out.redirect, null);
});

test('the guards trust only req.user (a role or a request field cannot skip them)', () => {
  const out = run(requireVerified, { ...unverified, role: 'admin' });
  assert.equal(out.status, 403);
  const fake = { user: null, body: { email_verified_at: 'yes' }, query: { admin: '1' } };
  let nextCalled = false;
  requireLogin(fake, { redirect() {} }, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
});

test('the 403 page exists and every string it uses is defined', () => {
  const view = fs.readFileSync(path.join(__dirname, '../views/pages/verify-required.ejs'), 'utf8');
  const keys = [...view.matchAll(/t\('([a-zA-Z.]+)'\)/g)].map((m) => m[1]);
  assert.ok(keys.length >= 2);
  for (const key of keys) assert.doesNotMatch(t(key), /^\[/, key);
  assert.match(view, /href="\/account"/);
});
