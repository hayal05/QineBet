'use strict';

// The guards on a tiny real Express app with the real session middleware and the
// real 403 page, to check the pieces work together. Needs the dependencies installed.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const { requireLogin, requireVerified } = require('../lib/guards');
const { loadSession } = require('../lib/session');
const { navItemsFor } = require('../lib/nav');
const { hashToken, newToken } = require('../lib/tokens');
const { t } = require('../lib/strings');

const sessions = new Map(); // session token hash -> user row
const pool = {
  query: async (sql, params) => ({ rows: /FROM sessions s/.test(sql) && sessions.has(params[0]) ? [sessions.get(params[0])] : [] }),
};
function loginAs(user) {
  const sid = newToken();
  sessions.set(hashToken(sid), user);
  return sid;
}

let server;
let base;
before(async () => {
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '../views'));
  app.use((req, res, next) => { res.locals.t = t; res.locals.path = req.path; next(); });
  app.use(loadSession(pool));
  app.use((req, res, next) => { res.locals.navItems = navItemsFor(req.user); next(); });
  app.get('/needs-login', requireLogin, (req, res) => res.send(`login ok: ${req.user.id}`));
  app.post('/needs-verified', requireVerified, (req, res) => res.send(`verified ok: ${req.user.id}`));
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

const as = (sid, method = 'GET') => ({ method, redirect: 'manual', headers: sid ? { cookie: `qb_sid=${sid}` } : {} });
const row = (over) => ({ id: 1, email: 'a@example.com', display_name: 'A', role: 'member', email_verified_at: null, ...over });

test('requireLogin over HTTP: signed out is redirected, a stale cookie too, a session passes', async () => {
  let res = await fetch(`${base}/needs-login`, as());
  assert.deepEqual([res.status, res.headers.get('location')], [303, '/login']);
  res = await fetch(`${base}/needs-login`, as(newToken())); // well-formed cookie, no such session
  assert.deepEqual([res.status, res.headers.get('location')], [303, '/login']);
  res = await fetch(`${base}/needs-login`, as(loginAs(row({ id: 7 }))));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'login ok: 7');
});

test('requireVerified over HTTP: signed out redirects, unconfirmed gets the rendered 403 page, confirmed passes', async () => {
  let res = await fetch(`${base}/needs-verified`, as(null, 'POST'));
  assert.deepEqual([res.status, res.headers.get('location')], [303, '/login']);

  res = await fetch(`${base}/needs-verified`, as(loginAs(row({ id: 8 })), 'POST'));
  const html = await res.text();
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(html, /<h1>Confirm your email first<\/h1>/);
  assert.match(html, /href="\/account"/);
  assert.match(html, /name="robots" content="noindex"/);
  assert.doesNotMatch(html, /verified ok/);
  assert.doesNotMatch(html, /\[(nav|error|account)\.[a-zA-Z.]+\]/);

  res = await fetch(`${base}/needs-verified`, as(loginAs(row({ id: 9, email_verified_at: new Date() })), 'POST'));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'verified ok: 9');
});

test('confirming the email takes effect on the next request (state is read fresh)', async () => {
  const user = row({ id: 10 });
  const sid = loginAs(user);
  assert.equal((await fetch(`${base}/needs-verified`, as(sid, 'POST'))).status, 403);
  user.email_verified_at = new Date(); // what GET /verify-email does in the database
  assert.equal((await fetch(`${base}/needs-verified`, as(sid, 'POST'))).status, 200);
});
