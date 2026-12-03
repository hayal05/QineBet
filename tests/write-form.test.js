'use strict';

// T5.4: the write form (GET /write). Saving (T5.5) is in tests/write-post.test.js. The guard rules are in
// tests/write-routes.test.js.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { hashToken } = require('../lib/tokens');

const sessions = new Map();
const queries = [];
const pool = {
  query: async (sql, params) => {
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    queries.push(sql);
    if (/FROM categories/.test(sql)) return { rows: [{ id: '1', name_en: 'Love', name_am: 'ፍቅር' }, { id: '2', name_en: 'Faith & <Hope>', name_am: 'እምነት' }] };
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
function login(confirmed) {
  const token = `f${counter += 1}`.padEnd(43, 'z');
  sessions.set(hashToken(token), { id: '41', email: 'w@example.com', display_name: 'Writer', role: 'member', email_verified_at: confirmed ? new Date() : null });
  return token;
}
const get = (sid) => fetch(`${base}/write`, { redirect: 'manual', headers: sid ? { cookie: `qb_sid=${sid}` } : {} });

test('signed out goes to /login and no category is read', async () => {
  queries.length = 0;
  const res = await get(null);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/login');
  assert.deepEqual(queries, []);
});

test('signed in but not confirmed gets the 403 page and no category is read', async () => {
  queries.length = 0;
  const res = await get(login(false));
  assert.equal(res.status, 403);
  assert.match(await res.text(), /Confirm your email first/);
  assert.deepEqual(queries, []);
});

test('a confirmed person gets the form: fields, limits, categories (escaped), defaults, CSRF token, no-store', async () => {
  const res = await get(login(true));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const html = await res.text();
  assert.match(html, /<form[^>]*action="\/write"[^>]*method="post"/);
  assert.match(html, /name="_csrf" value="[^"]+"/);
  assert.match(html, /name="title"[^>]*maxlength="200"/);
  assert.match(html, /<textarea[^>]*name="body"[^>]*maxlength="100000"/);
  for (const type of ['poem', 'story', 'essay']) assert.match(html, new RegExp(`<option value="${type}"`));
  assert.match(html, /<option value="story" selected>/);
  assert.match(html, /<option value="en" selected>/);
  assert.match(html, /<option value="am"[^>]*>አማርኛ<\/option>/);
  assert.match(html, /<option value="1">Love<\/option>/);
  assert.match(html, /<option value="2">Faith &amp; &lt;Hope&gt;<\/option>/);
  assert.doesNotMatch(html, /Faith & <Hope>/);
  assert.match(html, /name="robots"[^>]*noindex|noindex/);
  assert.match(html, /Save as draft/);
});

test('no missing interface string on the form', async () => {
  const html = await (await get(login(true))).text();
  assert.doesNotMatch(html, /\[(write|form|post|filter)\.[A-Za-z.]+\]/);
});

test('a signed-in person may send a long body to /write; a signed-out visitor is held to the default 100 KB', async () => {
  const sid = login(true);
  const big = new URLSearchParams({ body: 'ሰ'.repeat(90000) }).toString(); // about 800 KB encoded
  assert.ok(big.length > 700000);
  const send = (cookie) => fetch(`${base}/write`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) }, body: big });
  const signedIn = await send(`qb_sid=${sid}`);
  assert.notEqual(signedIn.status, 500, 'the body was read (it stops later, at CSRF)');
  assert.equal(signedIn.status, 403);                                          // no CSRF token: stopped after parsing
  const signedOut = await send(null);
  assert.equal(signedOut.status, 500);                                         // body too large for the default parser
});
