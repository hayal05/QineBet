'use strict';

// T5.11: nobody can read, edit, publish, unpublish or delete another user's post. One place that tries
// every post route as a second person, through the real app, and checks that the answer is the 404 page
// and that the stored rows are exactly as they were. A second block checks the SQL text of every
// posts statement that takes an id: it must also filter on the user (`user_id = $2`). The per-route
// happy paths are in edit-save, unpublish and delete tests; the per-function SQL is in the *-db tests.

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../app');
const { hashToken } = require('../lib/tokens');

const OWNER = '41';
const OTHER = '99';
const sessions = new Map();
let rows;
let statements;
const row = (o) => ({ title: 'Original title', body: 'Original body', type: 'story', language: 'en', category_id: '1', published_at: null, updated_at: new Date('2026-11-01T10:00:00Z'), ...o });
const fresh = () => [
  row({ id: '7', user_id: OWNER, status: 'draft' }),
  row({ id: '8', user_id: OWNER, status: 'published', published_at: new Date('2026-11-02T10:00:00Z') }),
];

// A small posts table that applies each statement the way the real SQL does: by id and user id together.
const pool = {
  query: async (sql, params) => {
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    if (/FROM categories/.test(sql)) return { rows: [{ id: '1', slug: 'x', name_en: 'X', name_am: 'X' }] };
    if (!/posts/.test(sql)) return { rows: [], rowCount: 0 };
    statements.push({ sql, params });
    const mine = rows.find((r) => r.id === params[0] && r.user_id === params[1]);
    if (/^DELETE FROM posts/.test(sql)) {
      if (!mine) return { rows: [] };
      rows.splice(rows.indexOf(mine), 1);
      return { rows: [{ id: mine.id }] };
    }
    if (/^UPDATE posts SET title/.test(sql)) {
      if (!mine) return { rows: [] };
      Object.assign(mine, { title: params[2], body: params[3], type: params[4], language: params[5], category_id: params[6] });
      return { rows: [{ id: mine.id }] };
    }
    if (/^UPDATE posts SET status = 'published'/.test(sql)) {
      if (!mine || mine.status !== 'draft') return { rows: [] };
      Object.assign(mine, { status: 'published', published_at: new Date() });
      return { rows: [{ id: mine.id }] };
    }
    if (/^UPDATE posts SET status = 'draft'/.test(sql)) {
      if (!mine || mine.status !== 'published') return { rows: [] };
      Object.assign(mine, { status: 'draft', published_at: null });
      return { rows: [{ id: mine.id }] };
    }
    if (/FROM posts WHERE id = \$1 AND user_id = \$2/.test(sql)) return { rows: mine ? [{ ...mine }] : [] };
    if (/FROM posts WHERE user_id/.test(sql)) return { rows: rows.filter((r) => r.user_id === params[0]) };
    throw new Error(`unexpected posts statement: ${sql}`);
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
beforeEach(() => { rows = fresh(); statements = []; });

let counter = 0;
function login(id) {
  const token = `o${counter += 1}`.padEnd(43, 'z');
  sessions.set(hashToken(token), { id, email: `u${id}@example.com`, display_name: `User ${id}`, role: 'member', email_verified_at: new Date() });
  return token;
}
const snapshot = () => JSON.stringify(rows);
const get = (sid, url) => fetch(`${base}${url}`, { redirect: 'manual', headers: { cookie: `qb_sid=${sid}` } });
async function post(sid, url, fields = {}) {
  const page = await fetch(`${base}/register`);
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
  return fetch(`${base}${url}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_sid=${sid}; qb_csrf=${csrf}` },
    body: new URLSearchParams({ _csrf: csrf, ...fields }),
  });
}
const goodForm = { title: 'Hijacked title', body: 'Hijacked body', type: 'poem', language: 'am', category_id: '1' };

// ---- another person's post, through every route ----------------------------

for (const id of ['7', '8']) {
  test(`post ${id}: another person gets the 404 page from every route and nothing changes`, async () => {
    const before = snapshot();
    const sid = login(OTHER);
    const attempts = [
      ['GET edit page', () => get(sid, `/posts/${id}/edit`)],
      ['GET delete page', () => get(sid, `/posts/${id}/delete`)],
      ['POST edit', () => post(sid, `/posts/${id}/edit`, goodForm)],
      ['POST publish', () => post(sid, `/posts/${id}/publish`)],
      ['POST unpublish', () => post(sid, `/posts/${id}/unpublish`)],
      ['POST delete', () => post(sid, `/posts/${id}/delete`)],
    ];
    for (const [name, run] of attempts) {
      const res = await run();
      assert.equal(res.status, 404, name);
      const html = await res.text();
      assert.doesNotMatch(html, /Original title|Original body|Hijacked/, `${name} leaks nothing`);
    }
    assert.equal(snapshot(), before, 'every row is exactly as it was');
  });
}

test('the same 404 comes for a post that does not exist, so the two cannot be told apart', async () => {
  const sid = login(OTHER);
  const theirs = await get(sid, '/posts/7/edit');
  const missing = await get(sid, '/posts/12345/edit');
  assert.equal(theirs.status, missing.status);
  assert.equal(await theirs.text(), await missing.text());
});

test('every attempt above reaches the database with the signed-in person\'s id, never the owner\'s', async () => {
  const sid = login(OTHER);
  for (const [method, url] of [['get', '/posts/7/edit'], ['get', '/posts/7/delete'], ['post', '/posts/7/edit'], ['post', '/posts/7/publish'], ['post', '/posts/8/unpublish'], ['post', '/posts/8/delete']]) {
    await (method === 'get' ? get(sid, url) : post(sid, url, goodForm));
  }
  assert.ok(statements.length >= 6);
  for (const s of statements) assert.equal(s.params[1], OTHER, s.sql.slice(0, 40));
});

// ---- the owner cannot hand a post away or change its state by editing -------

test('forged user_id, status and date fields in an edit are ignored', async () => {
  const sid = login(OWNER);
  const res = await post(sid, '/posts/7/edit', { ...goodForm, user_id: OTHER, status: 'published', published_at: '2020-01-01' });
  assert.equal(res.status, 303);
  const saved = rows.find((r) => r.id === '7');
  assert.equal(saved.title, 'Hijacked title', 'the form fields were saved');
  assert.equal(saved.user_id, OWNER);
  assert.equal(saved.status, 'draft');
  assert.equal(saved.published_at, null);
});

test('the other person cannot see the owner\'s posts in My posts, and the owner still can', async () => {
  const other = await (await get(login(OTHER), '/write/posts')).text();
  assert.doesNotMatch(other, /Original title/);
  const owner = await (await get(login(OWNER), '/write/posts')).text();
  assert.match(owner, /Original title/);
});

test('after all the failed attempts the owner can still edit, unpublish and delete their own posts', async () => {
  const other = login(OTHER);
  await post(other, '/posts/7/delete');
  await post(other, '/posts/8/delete');
  const owner = login(OWNER);
  assert.equal((await post(owner, '/posts/7/edit', goodForm)).status, 303);
  assert.equal((await post(owner, '/posts/8/unpublish')).status, 303);
  assert.equal((await post(owner, '/posts/7/delete')).status, 303);
  assert.deepEqual(rows.map((r) => r.id), ['8']);
});

// ---- the SQL text: every statement that takes a post id also takes the user -

test('every posts statement in db/posts.js that uses a post id also filters on user_id = $2', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'db', 'posts.js'), 'utf8');
  // SQL is either in backticks (it may contain 'quoted' words) or in a plain single-quoted string.
  const statementsInSource = [
    ...[...source.matchAll(/`([^`]*)`/g)].map((m) => m[1]),
    ...[...source.matchAll(/'((?:SELECT|DELETE)[^']*)'/g)].map((m) => m[1]),
  ].filter((s) => /^\s*(SELECT|UPDATE|DELETE|INSERT)\b[\s\S]*\bposts\b/.test(s));
  const allWithId = statementsInSource.filter((s) => /\bid = \$1\b/.test(s));
  // The one deliberate exception (T7.5): reading a published post for the public article page. It is a
  // SELECT that only returns rows with status = 'published', so it can never reveal a draft or change anything.
  const isPublicRead = (s) => /^\s*SELECT\b/.test(s) && /\bp\.status = 'published'/.test(s);
  assert.equal(allWithId.filter(isPublicRead).length, 1, 'exactly one public read by post id (findPublishedPost)');
  const withId = allWithId.filter((s) => !isPublicRead(s));
  assert.ok(withId.length === 8, `found ${withId.length} id statements (publish, unpublish, find, update, delete, set cover: 8 with their explaining SELECTs)`);
  for (const s of withId) assert.match(s, /\buser_id = \$2\b/, s.replace(/\s+/g, ' ').slice(0, 60));
});
