'use strict';

// T5.6: POST /posts/:id/publish through the real app. The database function is tested in
// tests/publish-db.test.js; the guard rules (signed out, unconfirmed, confirmed) are in
// tests/write-routes.test.js.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

// ---- through the real app --------------------------------------------------

const { createApp } = require('../app');
const { hashToken } = require('../lib/tokens');

const sessions = new Map();
const queries = [];
let updateRows = [{ id: '5' }];
let selectRows = [];
let updateError = null;
const pool = {
  query: async (sql, params) => {
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    queries.push({ sql, params });
    if (/^UPDATE posts SET status/.test(sql)) {
      if (updateError) throw updateError;
      return { rows: updateRows };
    }
    if (/^SELECT status FROM posts/.test(sql)) return { rows: selectRows };
    return { rows: [], rowCount: 0 };
  },
};

let server;
let base;
before(async () => {
  const app = createApp({ pool, authLimit: 1000 });
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

let counter = 0;
function login(id = '41') {
  const token = `u${counter += 1}`.padEnd(43, 'z');
  sessions.set(hashToken(token), { id, email: 'w@example.com', display_name: 'Writer', role: 'member', email_verified_at: new Date() });
  return token;
}

async function publish(sid, postId, fields = {}, { withToken = true } = {}) {
  const page = await fetch(`${base}/register`);
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
  return fetch(`${base}/posts/${postId}/publish`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_sid=${sid}; qb_csrf=${csrf}` },
    body: new URLSearchParams({ ...(withToken ? { _csrf: csrf } : {}), ...fields }),
  });
}

function reset() {
  queries.length = 0;
  updateRows = [{ id: '5' }];
  selectRows = [];
  updateError = null;
}

test('publishing your own draft redirects to My posts; the post id and your id are the only inputs', async () => {
  reset();
  const sid = login('41');
  const res = await publish(sid, '5', { user_id: '99', status: 'draft', published_at: '2001-01-01', body: 'x' });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/write/posts');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].params, ['5', '41']); // the forged user id, status, date and body are ignored
});

test('pressing publish again on a published post is harmless: same redirect', async () => {
  reset();
  updateRows = [];
  selectRows = [{ status: 'published' }];
  const res = await publish(login(), '5');
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/write/posts');
});

test('a post that is not yours (or does not exist) gives the normal 404 page', async () => {
  reset();
  updateRows = [];
  selectRows = [];
  const res = await publish(login('41'), '5');
  assert.equal(res.status, 404);
  assert.match(await res.text(), /Page not found/i);
});

test('an address that is not a post number gives 404 and no query runs', async () => {
  for (const bad of ['abc', '0', '05', '1.5', '-3', '9999999999999999', '1%20OR%201%3D1']) {
    reset();
    const res = await publish(login(), bad);
    assert.equal(res.status, 404, bad);
    assert.deepEqual(queries, [], bad);
  }
});

test('a draft with no text is not published: 400 with a clear message', async () => {
  reset();
  updateRows = [];
  selectRows = [{ status: 'draft' }];
  const res = await publish(login(), '5');
  assert.equal(res.status, 400);
  assert.match(await res.text(), /Add some writing first/);
});

test('a database error gives the generic 500 page and no details', async () => {
  reset();
  updateError = new Error('connection string postgres://secret');
  const noisy = console.error;
  console.error = () => {};
  try {
    const res = await publish(login(), '5');
    assert.equal(res.status, 500);
    assert.doesNotMatch(await res.text(), /secret|postgres/);
  } finally { console.error = noisy; }
});

test('without the CSRF token nothing is published', async () => {
  reset();
  const res = await publish(login(), '5', {}, { withToken: false });
  assert.equal(res.status, 403);
  assert.deepEqual(queries, []);
});

test('GET on the publish address does not publish anything', async () => {
  reset();
  const res = await fetch(`${base}/posts/5/publish`, { headers: { cookie: `qb_sid=${login()}` }, redirect: 'manual' });
  assert.equal(res.status, 404);
  assert.deepEqual(queries, []);
});
