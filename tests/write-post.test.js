'use strict';

// T5.5: POST /write through the real app (what is stored, what the person sees). The checks
// themselves are in tests/post-validate.test.js; the guard rules (signed out, unconfirmed,
// confirmed) are in tests/write-routes.test.js.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { MAX_POST_BODY } = require('../lib/validate');

const good = { title: 'My poem', type: 'poem', language: 'am', category_id: '3', body: 'line one\nline two' };

// ---- through the real app --------------------------------------------------

const { createApp } = require('../app');
const { hashToken } = require('../lib/tokens');

const sessions = new Map();
const inserts = [];
let insertError = null;
const pool = {
  query: async (sql, params) => {
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    if (/FROM categories/.test(sql)) return { rows: [{ id: '3', name_en: 'Life', name_am: 'ሕይወት' }] };
    if (/^INSERT INTO posts/.test(sql)) {
      if (insertError) throw insertError;
      inserts.push(params);
      return { rows: [{ id: '77' }] };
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

let counter = 0;
function login(id = '41') {
  const token = `p${counter += 1}`.padEnd(43, 'z');
  sessions.set(hashToken(token), { id, email: 'w@example.com', display_name: 'Writer', role: 'member', email_verified_at: new Date() });
  return token;
}

async function csrfPair() {
  const page = await fetch(`${base}/register`);
  return /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
}

async function post(sid, fields, { withToken = true } = {}) {
  const csrf = await csrfPair();
  return fetch(`${base}/write`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_sid=${sid}; qb_csrf=${csrf}` },
    body: new URLSearchParams({ ...(withToken ? { _csrf: csrf } : {}), ...fields }),
  });
}

test('a valid post is saved as a draft for the signed-in person and they are sent to My posts', async () => {
  inserts.length = 0;
  const sid = login('41');
  const res = await post(sid, { title: '  Hello   world ', type: 'essay', language: 'en', category_id: '3', body: 'one\r\n\r\n\r\ntwo  ' });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/write/posts');
  assert.deepEqual(inserts, [['41', '3', 'Hello world', 'one\n\ntwo', 'essay', 'en']]);
});

test('an id, user, status or date in the form is ignored: the author is the session, the post a draft', async () => {
  inserts.length = 0;
  const res = await post(login('41'), { ...good, user_id: '1', status: 'published', published_at: '2020-01-01', id: '5' });
  assert.equal(res.status, 303);
  assert.equal(inserts[0][0], '41');
  assert.equal(inserts[0].length, 6);
});

test('Amharic title and body are stored as typed (cleaned only)', async () => {
  inserts.length = 0;
  const res = await post(login(), { title: 'ሰላም ለሁሉ', type: 'poem', language: 'am', category_id: '3', body: 'ሰላም\r\nለሁሉ' });
  assert.equal(res.status, 303);
  assert.deepEqual(inserts[0].slice(2, 6), ['ሰላም ለሁሉ', 'ሰላም\nለሁሉ', 'poem', 'am']);
});

test('an empty body is saved as a draft', async () => {
  inserts.length = 0;
  const res = await post(login(), { ...good, body: '' });
  assert.equal(res.status, 303);
  assert.equal(inserts[0][3], '');
});

test('a body of exactly 100000 Amharic characters is accepted; one more is refused', async () => {
  inserts.length = 0;
  assert.equal((await post(login(), { ...good, body: 'ሀ'.repeat(MAX_POST_BODY) })).status, 303);
  assert.equal(inserts.length, 1);
  const res = await post(login(), { ...good, body: 'ሀ'.repeat(MAX_POST_BODY + 1) });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /too long/);
  assert.equal(inserts.length, 1);
});

test('errors re-show the form with status 400, keep what was typed (escaped), save nothing', async () => {
  inserts.length = 0;
  const res = await post(login(), { title: '', type: 'novel', language: 'fr', category_id: 'x', body: '<script>alert(1)</script> & more' });
  assert.equal(res.status, 400);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const html = await res.text();
  assert.match(html, /Enter a title of 1 to 200 characters/);
  assert.match(html, /Choose the kind of writing/);
  assert.match(html, /Choose the language of the writing/);
  assert.match(html, /Choose a category from the list/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; more/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /aria-invalid="true"/);
  assert.deepEqual(inserts, []);
});

test('a typed title and a chosen category stay in the form after an error', async () => {
  const res = await post(login(), { title: 'Keep "me"', type: 'poem', language: 'am', category_id: '3', body: 'x'.repeat(MAX_POST_BODY + 1) });
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.match(html, /value="Keep &#34;me&#34;"/);
  assert.match(html, /<option value="poem" selected>/);
  assert.match(html, /<option value="am" selected>/);
  assert.match(html, /<option value="3" selected>/);
});

test('a category that does not exist (foreign key) is a form error, not a 500, and the typed text stays', async () => {
  insertError = Object.assign(new Error('fk'), { code: '23503', constraint: 'posts_category_id_fkey' });
  try {
    const res = await post(login(), { ...good, title: 'Still here', category_id: '999' });
    assert.equal(res.status, 400);
    const html = await res.text();
    assert.match(html, /Choose a category from the list/);
    assert.match(html, /value="Still here"/);
  } finally { insertError = null; }
});

test('another database error gives the generic 500 page and no details', async () => {
  insertError = new Error('connection string postgres://secret');
  const noisy = console.error;
  console.error = () => {};
  try {
    const res = await post(login(), good);
    assert.equal(res.status, 500);
    assert.doesNotMatch(await res.text(), /secret|postgres/);
  } finally { insertError = null; console.error = noisy; }
});

test('without the CSRF token nothing is saved', async () => {
  inserts.length = 0;
  const res = await post(login(), good, { withToken: false });
  assert.equal(res.status, 403);
  assert.deepEqual(inserts, []);
});
