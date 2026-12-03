'use strict';

// T5.8c: POST /posts/:id/edit through the real app. The pool is a tiny in-memory "posts table"
// that applies updatePost's UPDATE only to the row's real owner, so these tests check what ends up
// stored (not only which query was sent). The guard rules (signed out, unconfirmed, confirmed) are
// in tests/write-routes.test.js; the SQL itself is in tests/update-post-db.test.js.

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { hashToken } = require('../lib/tokens');
const { MAX_POST_BODY } = require('../lib/validate');

const PUBLISHED_AT = new Date('2026-11-01T10:00:00Z');
const sessions = new Map();
const updates = []; // every UPDATE posts SET title ... that was sent: [sql, params]
let row; // the one post in the "table"
let updateError = null;

const freshRow = (overrides = {}) => ({
  id: '7', user_id: '41', title: 'Original', body: 'Original body', type: 'story', language: 'en',
  category_id: '1', status: 'published', published_at: PUBLISHED_AT, updated_at: new Date('2026-11-02T10:00:00Z'), ...overrides,
});

const pool = {
  query: async (sql, params) => {
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    if (/FROM categories/.test(sql)) return { rows: [{ id: '1', name_en: 'Love', name_am: 'ፍቅር' }, { id: '3', name_en: 'Life', name_am: 'ሕይወት' }] };
    if (/^UPDATE posts SET title/.test(sql)) {
      updates.push([sql, params]);
      if (updateError) throw updateError;
      const [postId, userId, title, body, type, language, categoryId] = params;
      if (row.id !== postId || row.user_id !== userId) return { rows: [], rowCount: 0 };
      Object.assign(row, { title, body, type, language, category_id: categoryId, updated_at: new Date() });
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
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
  const token = `s${counter += 1}`.padEnd(43, 'z');
  sessions.set(hashToken(token), { id, email: 'w@example.com', display_name: 'Writer', role: 'member', email_verified_at: new Date() });
  return token;
}

async function save(sid, postId, fields, { withToken = true } = {}) {
  const page = await fetch(`${base}/register`);
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
  return fetch(`${base}/posts/${postId}/edit`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_sid=${sid}; qb_csrf=${csrf}` },
    body: new URLSearchParams({ ...(withToken ? { _csrf: csrf } : {}), ...fields }),
  });
}

const good = { title: 'New title', type: 'poem', language: 'am', category_id: '3', body: 'new line one\nnew line two' };

test('the owner saves an edit: the fields change, they go to My posts, the published date stays', async () => {
  const res = await save(login('41'), '7', good);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/write/posts');
  assert.deepEqual(updates[0][1], ['7', '41', 'New title', 'new line one\nnew line two', 'poem', 'am', '3']);
  assert.equal(row.title, 'New title');
  assert.equal(row.type, 'poem');
  assert.equal(row.category_id, '3');
  assert.equal(row.published_at, PUBLISHED_AT);
  assert.equal(row.status, 'published');
});

test('editing a draft keeps it a draft with no date', async () => {
  row = freshRow({ status: 'draft', published_at: null });
  assert.equal((await save(login('41'), '7', good)).status, 303);
  assert.equal(row.status, 'draft');
  assert.equal(row.published_at, null);
});

test('input is cleaned like a new post (spaces, line endings)', async () => {
  const res = await save(login('41'), '7', { ...good, title: '  Hello   world ', body: 'one\r\n\r\n\r\ntwo  ' });
  assert.equal(res.status, 303);
  assert.equal(row.title, 'Hello world');
  assert.equal(row.body, 'one\n\ntwo');
});

test("another person's post: 404, unchanged, and the UPDATE was limited to the signed-in person", async () => {
  const res = await save(login('99'), '7', good);
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(updates[0][1].slice(0, 2), ['7', '99']);
  assert.equal(row.title, 'Original');
  assert.equal(row.body, 'Original body');
  assert.equal(row.published_at, PUBLISHED_AT);
});

test('a post that does not exist is the same 404', async () => {
  const res = await save(login('41'), '8', good);
  assert.equal(res.status, 404);
  assert.equal(row.title, 'Original');
});

test('a bad id is 404 and nothing is sent to the database', async () => {
  for (const id of ['0', 'abc', '07', '1234567890123456', '1%20OR%201']) {
    assert.equal((await save(login('41'), id, good)).status, 404, id);
  }
  assert.deepEqual(updates, []);
});

test('a user, status, date or id in the form is ignored', async () => {
  const res = await save(login('41'), '7', { ...good, user_id: '1', status: 'draft', published_at: '2020-01-01', id: '5' });
  assert.equal(res.status, 303);
  assert.equal(updates[0][1].length, 7);
  assert.deepEqual(updates[0][1].slice(0, 2), ['7', '41']);
  assert.equal(row.status, 'published');
  assert.equal(row.published_at, PUBLISHED_AT);
});

test('errors re-show the edit form with status 400, keep what was typed (escaped), save nothing', async () => {
  const res = await save(login('41'), '7', { title: '', type: 'novel', language: 'fr', category_id: 'x', body: '<script>alert(1)</script> & more' });
  assert.equal(res.status, 400);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const html = await res.text();
  assert.match(html, /<form[^>]*action="\/posts\/7\/edit"/);
  assert.match(html, /<h1[^>]*>Edit post<\/h1>/);
  assert.match(html, /Save changes/);
  assert.match(html, /Enter a title of 1 to 200 characters/);
  assert.match(html, /Choose a category from the list/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; more/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.deepEqual(updates, []);
  assert.equal(row.title, 'Original');
});

test('a category that does not exist (foreign key) is a form error on the edit form, not a 500', async () => {
  updateError = Object.assign(new Error('fk'), { code: '23503', constraint: 'posts_category_id_fkey' });
  const res = await save(login('41'), '7', { ...good, title: 'Still here', category_id: '999' });
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.match(html, /<form[^>]*action="\/posts\/7\/edit"/);
  assert.match(html, /Choose a category from the list/);
  assert.match(html, /value="Still here"/);
  assert.equal(row.title, 'Original');
});

test('another database error gives the generic 500 page and no details', async () => {
  updateError = new Error('connection string postgres://secret');
  const noisy = console.error;
  console.error = () => {};
  try {
    const res = await save(login('41'), '7', good);
    assert.equal(res.status, 500);
    assert.doesNotMatch(await res.text(), /secret|postgres/);
  } finally { console.error = noisy; }
});

test('a body of exactly the limit in Amharic (over 100 KB as a form) can be saved; one more is refused', async () => {
  const sid = login('41');
  assert.equal((await save(sid, '7', { ...good, body: 'ሀ'.repeat(MAX_POST_BODY) })).status, 303);
  assert.equal([...row.body].length, MAX_POST_BODY);
  updates.length = 0;
  const res = await save(sid, '7', { ...good, body: 'ሀ'.repeat(MAX_POST_BODY + 1) });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /too long/);
  assert.deepEqual(updates, []);
});

test('without the CSRF token nothing is saved', async () => {
  const res = await save(login('41'), '7', good, { withToken: false });
  assert.equal(res.status, 403);
  assert.deepEqual(updates, []);
  assert.equal(row.title, 'Original');
});
