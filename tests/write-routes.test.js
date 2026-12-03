'use strict';

// T4.6: nobody can change data without a confirmed email, and no write route can
// be added without deciding which group it belongs to.
//
// HOW TO ADD A ROUTE (Tasks 5, 9, ...): a new POST/PUT/PATCH/DELETE route must be
// listed in exactly one place below.
//   - WRITE_ROUTES: it needs `requireVerified`. Give a valid body and the status
//     a confirmed person gets. This file then checks signed out, unconfirmed and
//     confirmed people for you.
//   - OPEN_ROUTES: it is deliberately open to unconfirmed people or signed-out
//     visitors. Write the reason.
// The scan test fails if a route in routes/*.js or app.js is in neither list.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../app');
const { hashToken } = require('../lib/tokens');

const WRITE_ROUTES = [
  {
    name: 'edit own profile',
    form: '/account/edit', // the page that shows the form is guarded too
    method: 'POST',
    path: '/account/edit',
    body: { display_name: 'New Name', bio: 'New bio' },
    okStatus: 303, // redirect to the profile
  },
  {
    name: 'save a new post as a draft',
    form: '/write',
    method: 'POST',
    path: '/write',
    body: { title: 'A title', type: 'story', language: 'en', category_id: '1', body: 'Some words.' },
    okStatus: 303, // redirect to My posts
  },
  {
    name: 'publish a draft',
    form: '/write/posts', // no form page; My posts, where people land afterwards, is guarded too
    method: 'POST',
    path: '/posts/:id/publish', // the pattern as written in routes/
    url: '/posts/9/publish', // a real address to send to
    body: {},
    okStatus: 303, // redirect to My posts
  },
  {
    name: 'unpublish a post',
    form: '/write/posts',
    method: 'POST',
    path: '/posts/:id/unpublish',
    url: '/posts/9/unpublish',
    body: {},
    okStatus: 303, // redirect to My posts
  },
  {
    name: 'delete a post',
    form: '/write/posts', // the confirmation page needs a post; My posts, where people land afterwards, is guarded too
    method: 'POST',
    path: '/posts/:id/delete',
    url: '/posts/9/delete',
    body: {},
    okStatus: 303, // redirect to My posts
  },
  {
    name: 'save an edit to a post',
    form: '/write/posts', // the edit page needs a post; My posts, where people land afterwards, is guarded too
    method: 'POST',
    path: '/posts/:id/edit',
    url: '/posts/9/edit',
    body: { title: 'A title', type: 'story', language: 'en', category_id: '1', body: 'Some words.' },
    okStatus: 303, // redirect to My posts
  },
  {
    name: 'post a comment',
    form: '/write/posts', // the comment form is on a public page; My posts is guarded too
    method: 'POST',
    path: '/posts/:id/comments',
    url: '/posts/9/comments',
    body: { body: 'A comment.' },
    okStatus: 303, // redirect back to the comment
  },
  {
    name: 'delete a comment',
    form: '/write/posts',
    method: 'POST',
    path: '/comments/:id/delete',
    url: '/comments/5/delete',
    body: {},
    okStatus: 303, // redirect back to the post
  },
  {
    name: 'like or unlike a post',
    form: '/write/posts',
    method: 'POST',
    path: '/posts/:id/react',
    url: '/posts/9/react',
    body: {},
    okStatus: 303, // redirect back to the post
  },
];

const OPEN_ROUTES = {
  'POST /register': 'visitors create accounts',
  'POST /login': 'visitors sign in; unconfirmed people must be able to reach resend',
  'POST /logout': 'anyone signed in may sign out',
  'POST /forgot-password': 'signed-out people ask for a reset link',
  'POST /reset-password': 'the reset link is the credential',
  'POST /resend-verification': 'unconfirmed people ask for a new confirmation link (needs only a login)',
};

// ---- the scan: every write route in the source is classified ---------------

test('every POST/PUT/PATCH/DELETE route in routes/ and app.js is listed as write or open', () => {
  const root = path.join(__dirname, '..');
  const files = [path.join(root, 'app.js'), ...fs.readdirSync(path.join(root, 'routes')).map((f) => path.join(root, 'routes', f))];
  const found = [];
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    const anyWrite = src.match(/\b(?:router|app)\.(?:post|put|patch|delete)\(/g) || [];
    const readable = [...src.matchAll(/\b(?:router|app)\.(post|put|patch|delete)\(\s*'([^']+)'/g)];
    assert.equal(readable.length, anyWrite.length, `${path.basename(file)} defines a write route this test cannot read; use a plain string path`);
    for (const [, method, p] of readable) found.push(`${method.toUpperCase()} ${p}`);
  }
  const listed = new Set([...WRITE_ROUTES.map((r) => `${r.method} ${r.path}`), ...Object.keys(OPEN_ROUTES)]);
  for (const route of found) assert.ok(listed.has(route), `${route} is not classified in tests/write-routes.test.js`);
  for (const route of listed) assert.ok(found.includes(route), `${route} is listed but no longer exists`);
  for (const r of WRITE_ROUTES) assert.ok(!Object.hasOwn(OPEN_ROUTES, `${r.method} ${r.path}`), `${r.path} is in both lists`);
});

test('every write route in the source has requireVerified in front of its handler', () => {
  const dir = path.join(__dirname, '../routes');
  const lines = fs.readdirSync(dir).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n'));
  for (const r of WRITE_ROUTES) {
    const line = lines.find((l) => l.includes(`router.${r.method.toLowerCase()}('${r.path}'`));
    assert.ok(line, `${r.path} found in routes/`);
    assert.match(line, /requireVerified/, `${r.method} ${r.path}`);
  }
});

// ---- the behaviour: signed out, unconfirmed, confirmed ---------------------

const writes = []; // queries that are not the session lookup (a handler ran)
const sessions = new Map();
const mails = [];
const pool = {
  query: async (sql, params) => {
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    writes.push(sql);
    if (/^UPDATE users SET display_name/.test(sql)) return { rowCount: 1, rows: [] };
    if (/^INSERT INTO posts/.test(sql)) return { rows: [{ id: '9' }], rowCount: 1 };
    if (/^UPDATE posts SET status/.test(sql)) return { rows: [{ id: '9' }], rowCount: 1 };
    if (/^UPDATE posts SET status = 'draft'/.test(sql)) return { rows: [{ id: '9' }], rowCount: 1 };
    if (/^UPDATE posts SET title/.test(sql)) return { rows: [{ id: '9' }], rowCount: 1 };
    if (/^DELETE FROM posts/.test(sql)) return { rows: [{ id: '9' }], rowCount: 1 };
    if (/^INSERT INTO comments/.test(sql)) return { rows: [{ id: '5' }], rowCount: 1 };
    if (/^DELETE FROM comments/.test(sql)) return { rows: [{ post_id: '9' }], rowCount: 1 };
    if (/^INSERT INTO reactions/.test(sql)) return { rows: [{ post_id: '9' }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  },
};
const mailer = { send: async (m) => { mails.push(m); return { sent: true }; } };

let server;
let base;
before(async () => {
  const app = createApp({ pool, mailer, appUrl: 'https://qinebet.example', authLimit: 1000 });
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

let counter = 0;
function login({ confirmed, role = 'member', id = '31' }) {
  const token = `w${counter += 1}`.padEnd(43, 'z');
  sessions.set(hashToken(token), { id, email: 'p@example.com', display_name: 'Pat', role, email_verified_at: confirmed ? new Date() : null });
  return token;
}

// Sends a write with a valid CSRF token, so the test reaches the guard
// (without a token the request would stop earlier, which is also correct).
async function send(route, sid, body = route.body) {
  const cookie = sid ? `qb_sid=${sid}` : '';
  const page = await fetch(`${base}/register`);
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
  return fetch(`${base}${route.url || route.path}`, {
    method: route.method,
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `${cookie}; qb_csrf=${csrf}` },
    body: new URLSearchParams({ _csrf: csrf, ...body }),
  });
}

for (const route of WRITE_ROUTES) {
  test(`${route.name}: signed out is sent to /login and nothing runs`, async () => {
    writes.length = 0;
    for (const res of [await send(route, null), await fetch(`${base}${route.form}`, { redirect: 'manual' })]) {
      assert.equal(res.status, 303);
      assert.equal(res.headers.get('location'), '/login');
    }
    assert.deepEqual(writes, []);
  });

  test(`${route.name}: a stale or forged session cookie counts as signed out`, async () => {
    writes.length = 0;
    const res = await send(route, 'nope'.padEnd(43, 'q'));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), '/login');
    assert.deepEqual(writes, []);
  });

  for (const role of ['member', 'moderator', 'admin']) {
    test(`${route.name}: unconfirmed ${role} gets the 403 page and nothing runs (form and save)`, async () => {
      writes.length = 0;
      const sid = login({ confirmed: false, role });
      for (const res of [await send(route, sid), await fetch(`${base}${route.form}`, { headers: { cookie: `qb_sid=${sid}` }, redirect: 'manual' })]) {
        assert.equal(res.status, 403);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.match(await res.text(), /Confirm your email first/);
      }
      assert.deepEqual(writes, []);
    });
  }

  test(`${route.name}: a body that claims to be confirmed or an admin does not help`, async () => {
    writes.length = 0;
    const sid = login({ confirmed: false });
    const res = await send(route, sid, { ...route.body, email_verified_at: '2026-01-01', role: 'admin', verified: 'true' });
    assert.equal(res.status, 403);
    assert.deepEqual(writes, []);
  });

  test(`${route.name}: a confirmed person is let through`, async () => {
    writes.length = 0;
    const res = await send(route, login({ confirmed: true }));
    assert.equal(res.status, route.okStatus);
    assert.ok(writes.length >= 1, 'the handler ran');
  });
}

test('open routes stay usable by an unconfirmed person: sign out and ask for a new link', async () => {
  const sid = login({ confirmed: false });
  const out = await send({ method: 'POST', path: '/logout' }, sid, {});
  assert.equal(out.status, 303);
  assert.equal(out.headers.get('location'), '/');
  mails.length = 0;
  const resend = await send({ method: 'POST', path: '/resend-verification' }, login({ confirmed: false }), {});
  assert.equal(resend.status, 200);
  assert.equal(mails.length, 1);
});
