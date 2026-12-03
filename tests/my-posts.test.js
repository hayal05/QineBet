'use strict';

// T5.7: GET /write/posts through the real app. The database function is in tests/my-posts-db.test.js.
// Publishing from the list uses the T5.6 route (tests/publish.test.js).

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { hashToken } = require('../lib/tokens');

const sessions = new Map();
const queries = [];
let postRows = [];
const pool = {
  query: async (sql, params) => {
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    queries.push({ sql, params });
    if (/FROM posts WHERE user_id/.test(sql)) return { rows: postRows };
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
function login({ id = '41', confirmed = true } = {}) {
  const token = `m${counter += 1}`.padEnd(43, 'z');
  sessions.set(hashToken(token), { id, email: 'm@example.com', display_name: 'Writer', role: 'member', email_verified_at: confirmed ? new Date() : null });
  return token;
}
const get = (sid) => fetch(`${base}/write/posts`, { redirect: 'manual', headers: sid ? { cookie: `qb_sid=${sid}` } : {} });

test('signed out goes to /login and nothing is read; unconfirmed gets the 403 page and nothing is read', async () => {
  queries.length = 0;
  const out = await get(null);
  assert.equal(out.status, 303);
  assert.equal(out.headers.get('location'), '/login');
  const unconfirmed = await get(login({ confirmed: false }));
  assert.equal(unconfirmed.status, 403);
  assert.deepEqual(queries, []);
});

test('an empty list shows the empty message and a way to write', async () => {
  postRows = [];
  const res = await get(login());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const html = await res.text();
  assert.match(html, /You have not written anything yet/);
  assert.match(html, /href="\/write"/);
  assert.doesNotMatch(html, /\[myPosts\./);
});

test('the list reads only the signed-in person\'s posts', async () => {
  queries.length = 0;
  postRows = [];
  await get(login({ id: '77' }));
  const q = queries.find((x) => /FROM posts WHERE user_id/.test(x.sql));
  assert.equal(q.params[0], '77');
});

test('drafts have a Publish button to the T5.6 route with a CSRF token; published posts show their date and no button', async () => {
  postRows = [
    { id: '12', title: 'A <b>draft</b>', type: 'story', language: 'en', status: 'draft', published_at: null, updated_at: new Date('2026-12-03T10:00:00Z') },
    { id: '11', title: 'ሰላም', type: 'poem', language: 'am', status: 'published', published_at: new Date('2026-12-01T23:30:00Z'), updated_at: new Date('2026-12-01T23:30:00Z') },
  ];
  const html = await (await get(login())).text();
  assert.match(html, /action="\/posts\/12\/publish" method="post"/);
  assert.match(html, /name="_csrf" value="[^"]+"/);
  assert.doesNotMatch(html, /\/posts\/11\/publish/);
  assert.match(html, /Draft, last saved 3 December 2026/);
  assert.match(html, /Published 1 December 2026/); // UTC day
  assert.match(html, /<h2 class="my-post-title" lang="am">ሰላም<\/h2>/);
  assert.match(html, /A &lt;b&gt;draft&lt;\/b&gt;/); // titles are escaped
  assert.doesNotMatch(html, /<b>draft<\/b>/);
});
