'use strict';

// T5.8b: GET /posts/:id/edit and the Edit link on My posts, through the real app.
// Saving the edit is T5.8c. The database function is in tests/update-post-db.test.js.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { hashToken } = require('../lib/tokens');
const { t } = require('../lib/strings');

const sessions = new Map();
const queries = [];
let postRow = null; // what findOwnPost's SELECT returns, or null
const pool = {
  query: async (sql, params) => {
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    queries.push({ sql, params });
    if (/FROM categories/.test(sql)) return { rows: [{ id: '1', name_en: 'Love', name_am: 'ፍቅር' }, { id: '2', name_en: 'Faith', name_am: 'እምነት' }] };
    if (/SELECT id, title, body/.test(sql)) return { rows: postRow ? [postRow] : [] };
    if (/FROM posts WHERE user_id/.test(sql)) return { rows: [{ id: '7', title: 'My <poem>', type: 'poem', language: 'en', status: 'published', published_at: new Date('2026-12-01'), updated_at: new Date('2026-12-02') }] };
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
function login(confirmed = true) {
  const token = `e${counter += 1}`.padEnd(43, 'z');
  sessions.set(hashToken(token), { id: '41', email: 'e@example.com', display_name: 'Writer', role: 'member', email_verified_at: confirmed ? new Date() : null });
  return token;
}
const get = (path, sid) => fetch(`${base}${path}`, { redirect: 'manual', headers: sid ? { cookie: `qb_sid=${sid}` } : {} });

test('signed out goes to /login; unconfirmed gets 403; no post is read for either', async () => {
  queries.length = 0;
  const out = await get('/posts/7/edit', null);
  assert.equal(out.status, 303);
  assert.equal(out.headers.get('location'), '/login');
  assert.equal((await get('/posts/7/edit', login(false))).status, 403);
  assert.deepEqual(queries, []);
});

test('a bad id is 404 and nothing is read', async () => {
  queries.length = 0;
  for (const id of ['0', 'abc', '07', '1234567890123456', '1%20OR%201']) {
    assert.equal((await get(`/posts/${id}/edit`, login())).status, 404, id);
  }
  assert.deepEqual(queries, []);
});

test('a post that is not theirs (or missing) is 404, and the read is limited to the signed-in person', async () => {
  queries.length = 0;
  postRow = null;
  const res = await get('/posts/7/edit', login());
  assert.equal(res.status, 404);
  const read = queries.find((q) => /SELECT id, title, body/.test(q.sql));
  assert.deepEqual(read.params, ['7', '41']);
});

test('their own post fills the form and posts to its own edit address', async () => {
  postRow = { id: '7', title: 'A <b>title</b>', body: 'Line one\nLine two', type: 'poem', language: 'am', category_id: '2', status: 'published', published_at: new Date() };
  const res = await get('/posts/7/edit', login());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const html = await res.text();
  assert.match(html, /<form[^>]*action="\/posts\/7\/edit"[^>]*method="post"/);
  assert.match(html, /name="_csrf" value="[^"]+"/);
  assert.match(html, /name="title"[^>]*value="A &lt;b&gt;title&lt;\/b&gt;"/);
  assert.doesNotMatch(html, /A <b>title/);
  assert.match(html, /<textarea[^>]*name="body"[^>]*>Line one\nLine two<\/textarea>/);
  assert.match(html, /<option value="poem" selected>/);
  assert.match(html, /<option value="am" selected>/);
  assert.match(html, /<option value="2" selected>/);
  assert.match(html, /Save changes/);
  assert.doesNotMatch(html, /Save as draft/);
  assert.match(html, /<h1[^>]*>Edit post<\/h1>/);
  assert.match(html, /noindex/);
  assert.doesNotMatch(html, /\[(write|form|post|filter|myPosts)\.[A-Za-z.]+\]/);
});

test('the new-post form is unchanged', async () => {
  const html = await (await get('/write', login())).text();
  assert.match(html, /<form[^>]*action="\/write"/);
  assert.match(html, /Save as draft/);
  assert.match(html, /<h1[^>]*>Write<\/h1>/);
});

test('My posts has an Edit link for each post (draft or published), with the title for screen readers', async () => {
  const html = await (await get('/write/posts', login())).text();
  assert.match(html, /<a class="btn btn-quiet" href="\/posts\/7\/edit">Edit<span class="visually-hidden">: My &lt;poem&gt;<\/span><\/a>/);
});

test('the new strings exist', () => {
  for (const key of ['write.editTitle', 'write.editIntro', 'form.saveChanges', 'myPosts.edit']) assert.notEqual(t(key), key);
});
