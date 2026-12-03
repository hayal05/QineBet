'use strict';

// T5.9: unpublishing a post. The database function is tested with a fake pool, the route and the
// button on My posts through the real app with a tiny in-memory posts table that applies the UPDATE
// only to the row's real owner. The guard rules (signed out, unconfirmed, confirmed) are in
// tests/write-routes.test.js.

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { unpublishPost } = require('../db/posts');
const { createApp } = require('../app');
const { hashToken } = require('../lib/tokens');
const { t } = require('../lib/strings');

// ---- unpublishPost ---------------------------------------------------------

function fakePool({ update = [], select = [], error = null } = {}) {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (error) throw error;
      return { rows: /^UPDATE/.test(sql.trim()) ? update : select };
    },
  };
}

test('unpublishPost: one UPDATE limited to the person\'s own published post; it clears the date and touches nothing else', async () => {
  const pool = fakePool({ update: [{ id: '5' }] });
  assert.equal(await unpublishPost(pool, '41', '5'), 'unpublished');
  assert.equal(pool.calls.length, 1, 'no extra query when it worked');
  const { sql, params } = pool.calls[0];
  assert.deepEqual(params, ['5', '41']); // post id, then the signed-in person
  assert.match(sql, /^UPDATE posts SET status = 'draft', published_at = NULL, updated_at = now\(\)/);
  assert.match(sql, /WHERE id = \$1 AND user_id = \$2 AND status = 'published'/);
  assert.doesNotMatch(sql, /\$3|title|body/);
});

test('unpublishPost: a post that is already a draft is reported as already', async () => {
  const pool = fakePool({ update: [], select: [{ status: 'draft' }] });
  assert.equal(await unpublishPost(pool, '41', '5'), 'already');
});

test('unpublishPost: not theirs or missing is not_found, and the SELECT is limited to their own', async () => {
  const pool = fakePool({ update: [], select: [] });
  assert.equal(await unpublishPost(pool, '41', '5'), 'not_found');
  assert.match(pool.calls[1].sql, /WHERE id = \$1 AND user_id = \$2/);
  assert.deepEqual(pool.calls[1].params, ['5', '41']);
});

test('unpublishPost: a database error is thrown, not hidden', async () => {
  await assert.rejects(unpublishPost(fakePool({ error: new Error('down') }), '41', '5'), /down/);
});

// ---- through the real app --------------------------------------------------

const PUBLISHED_AT = new Date('2026-11-01T10:00:00Z');
const sessions = new Map();
const updates = [];
let row;
let updateError = null;
const freshRow = (o = {}) => ({ id: '7', user_id: '41', title: 'Mine <b>', body: 'Body text', type: 'story', language: 'en', category_id: '1', status: 'published', published_at: PUBLISHED_AT, updated_at: PUBLISHED_AT, ...o });

const pool = {
  query: async (sql, params) => {
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    if (/^UPDATE posts SET status = 'draft'/.test(sql)) {
      updates.push(params);
      if (updateError) throw updateError;
      if (row.id === params[0] && row.user_id === params[1] && row.status === 'published') {
        Object.assign(row, { status: 'draft', published_at: null, updated_at: new Date() });
        return { rows: [{ id: row.id }] };
      }
      return { rows: [] };
    }
    if (/^SELECT status FROM posts/.test(sql)) return { rows: row.id === params[0] && row.user_id === params[1] ? [{ status: row.status }] : [] };
    if (/FROM posts WHERE user_id/.test(sql)) return { rows: [row] };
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
beforeEach(() => { row = freshRow(); updates.length = 0; updateError = null; });

let counter = 0;
function login(id = '41') {
  const token = `n${counter += 1}`.padEnd(43, 'z');
  sessions.set(hashToken(token), { id, email: 'w@example.com', display_name: 'Writer', role: 'member', email_verified_at: new Date() });
  return token;
}

async function unpublish(sid, postId, fields = {}, { withToken = true } = {}) {
  const page = await fetch(`${base}/register`);
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
  return fetch(`${base}/posts/${postId}/unpublish`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_sid=${sid}; qb_csrf=${csrf}` },
    body: new URLSearchParams({ ...(withToken ? { _csrf: csrf } : {}), ...fields }),
  });
}

test('the owner unpublishes: the post becomes a draft with no date, and they go to My posts', async () => {
  const res = await unpublish(login('41'), '7');
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/write/posts');
  assert.deepEqual(updates, [['7', '41']]);
  assert.equal(row.status, 'draft');
  assert.equal(row.published_at, null);
  assert.equal(row.title, 'Mine <b>');
  assert.equal(row.body, 'Body text');
});

test('pressing it again on a draft is harmless: same redirect, still a draft', async () => {
  const sid = login('41');
  await unpublish(sid, '7');
  const res = await unpublish(sid, '7');
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/write/posts');
  assert.equal(row.status, 'draft');
});

test("another person's post: 404 and it stays published with its date", async () => {
  const res = await unpublish(login('99'), '7');
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(row.status, 'published');
  assert.equal(row.published_at, PUBLISHED_AT);
});

test('a post that does not exist is the same 404', async () => {
  assert.equal((await unpublish(login('41'), '8')).status, 404);
  assert.equal(row.status, 'published');
});

test('a bad id is 404 and nothing is sent to the database', async () => {
  for (const id of ['0', 'abc', '07', '1234567890123456', '1%20OR%201']) {
    assert.equal((await unpublish(login('41'), id)).status, 404, id);
  }
  assert.deepEqual(updates, []);
});

test('a user, status or date in the form is ignored', async () => {
  const res = await unpublish(login('41'), '7', { user_id: '1', status: 'published', published_at: '2020-01-01' });
  assert.equal(res.status, 303);
  assert.deepEqual(updates, [['7', '41']]);
  assert.equal(row.status, 'draft');
});

test('without the CSRF token nothing changes', async () => {
  const res = await unpublish(login('41'), '7', {}, { withToken: false });
  assert.equal(res.status, 403);
  assert.deepEqual(updates, []);
  assert.equal(row.status, 'published');
});

test('a database error gives the generic 500 page and no details', async () => {
  updateError = new Error('connection string postgres://secret');
  const noisy = console.error;
  console.error = () => {};
  try {
    const res = await unpublish(login('41'), '7');
    assert.equal(res.status, 500);
    assert.doesNotMatch(await res.text(), /secret|postgres/);
  } finally { console.error = noisy; }
});

const myPosts = (sid) => fetch(`${base}/write/posts`, { headers: { cookie: `qb_sid=${sid}` } }).then((r) => r.text());

test('My posts: a published post has an Unpublish button (with the title for screen readers) and no Publish button', async () => {
  const html = await myPosts(login('41'));
  assert.match(html, /<form action="\/posts\/7\/unpublish" method="post">\s*<input[^>]*name="_csrf"[^>]*>\s*<button class="btn btn-quiet" type="submit">Unpublish<span class="visually-hidden">: Mine &lt;b&gt;<\/span><\/button>/);
  assert.doesNotMatch(html, /\/posts\/7\/publish/);
});

test('My posts: a draft has a Publish button and no Unpublish button', async () => {
  row = freshRow({ status: 'draft', published_at: null });
  const html = await myPosts(login('41'));
  assert.match(html, /\/posts\/7\/publish/);
  assert.doesNotMatch(html, /unpublish/i);
});

test('the new string exists', () => {
  assert.notEqual(t('myPosts.unpublish'), 'myPosts.unpublish');
});
