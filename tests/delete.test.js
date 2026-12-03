'use strict';

// T5.10b and T5.10c: the confirmation page, the delete route and the Delete button on My posts,
// through the real app with a tiny in-memory posts table that applies the DELETE only to the row's
// real owner. The database function is in tests/delete-db.test.js; the guard rules (signed out,
// unconfirmed, confirmed) are in tests/write-routes.test.js.

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { hashToken } = require('../lib/tokens');
const { t } = require('../lib/strings');

const sessions = new Map();
const deletes = [];
const reads = [];
let rows;
let deleteError = null;
const freshRow = (o = {}) => ({ id: '7', user_id: '41', title: 'Mine <b>', body: 'Body text', type: 'story', language: 'en', category_id: '1', status: 'draft', published_at: null, updated_at: new Date('2026-11-01T10:00:00Z'), ...o });

const pool = {
  query: async (sql, params) => {
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    if (/^DELETE FROM posts/.test(sql)) {
      deletes.push(params);
      if (deleteError) throw deleteError;
      const i = rows.findIndex((r) => r.id === params[0] && r.user_id === params[1]);
      if (i === -1) return { rows: [] };
      const [gone] = rows.splice(i, 1);
      return { rows: [{ id: gone.id }] };
    }
    if (/FROM posts WHERE id = \$1 AND user_id = \$2/.test(sql)) {
      reads.push(params);
      return { rows: rows.filter((r) => r.id === params[0] && r.user_id === params[1]) };
    }
    if (/FROM posts WHERE user_id/.test(sql)) return { rows: rows.filter((r) => r.user_id === params[0]) };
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
beforeEach(() => { rows = [freshRow()]; deletes.length = 0; reads.length = 0; deleteError = null; });

let counter = 0;
function login(id = '41', confirmed = true) {
  const token = `d${counter += 1}`.padEnd(43, 'z');
  sessions.set(hashToken(token), { id, email: 'w@example.com', display_name: 'Writer', role: 'member', email_verified_at: confirmed ? new Date() : null });
  return token;
}

const getPage = (sid, url) => fetch(`${base}${url}`, { redirect: 'manual', headers: sid ? { cookie: `qb_sid=${sid}` } : {} });

async function del(sid, postId, fields = {}, { withToken = true } = {}) {
  const page = await fetch(`${base}/register`);
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
  return fetch(`${base}/posts/${postId}/delete`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_sid=${sid}; qb_csrf=${csrf}` },
    body: new URLSearchParams({ ...(withToken ? { _csrf: csrf } : {}), ...fields }),
  });
}

// ---- the confirmation page (T5.10b) ----------------------------------------

test('the confirmation page shows the title (escaped), the warning, a form with a CSRF token and a way back, and deletes nothing', async () => {
  const res = await getPage(login(), '/posts/7/delete');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const html = await res.text();
  assert.match(html, /<meta name="robots" content="noindex/);
  assert.match(html, new RegExp(t('write.deleteTitle')));
  assert.match(html, /Mine &lt;b&gt;/);
  assert.doesNotMatch(html, /Mine <b>/);
  assert.match(html, new RegExp(t('write.deleteWarning')));
  assert.doesNotMatch(html, new RegExp(t('write.deleteWarningPublished').slice(0, 20)), 'a draft has no readers to warn about');
  assert.match(html, /<form action="\/posts\/7\/delete" method="post"/);
  assert.match(html, /name="_csrf" value="[^"]+"/);
  assert.match(html, /href="\/write\/posts"[^>]*>Cancel/);
  assert.deepEqual(deletes, []);
  assert.equal(rows.length, 1);
});

test('the confirmation page for a published post adds the readers warning', async () => {
  rows = [freshRow({ status: 'published', published_at: new Date('2026-11-01T10:00:00Z') })];
  const html = await (await getPage(login(), '/posts/7/delete')).text();
  assert.match(html, /readers will no longer see it/);
});

test('the confirmation page: signed out goes to /login, unconfirmed gets 403, and nothing is read', async () => {
  const out = await getPage(null, '/posts/7/delete');
  assert.equal(out.status, 303);
  assert.equal(out.headers.get('location'), '/login');
  const unconfirmed = await getPage(login('41', false), '/posts/7/delete');
  assert.equal(unconfirmed.status, 403);
  assert.deepEqual(reads, []);
});

test('the confirmation page: someone else\'s post, a missing post and bad ids all give the 404 page', async () => {
  const other = await getPage(login('99'), '/posts/7/delete');
  assert.equal(other.status, 404);
  assert.doesNotMatch(await other.text(), /Mine/);
  assert.equal((await getPage(login(), '/posts/8/delete')).status, 404);
  reads.length = 0;
  for (const bad of ['abc', '05', '1234567890123456', '7x']) {
    assert.equal((await getPage(login(), `/posts/${bad}/delete`)).status, 404, bad);
  }
  assert.deepEqual(reads, [], 'bad ids never reach the database');
});

// ---- the delete route (T5.10c) ---------------------------------------------

test('the owner deletes: the post is gone and they go to My posts', async () => {
  const res = await del(login('41'), '7');
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/write/posts');
  assert.deepEqual(deletes, [['7', '41']]);
  assert.equal(rows.length, 0);
});

test('a published post can be deleted too', async () => {
  rows = [freshRow({ status: 'published', published_at: new Date() })];
  const res = await del(login('41'), '7');
  assert.equal(res.status, 303);
  assert.equal(rows.length, 0);
});

test('someone else\'s post gives the 404 page and is not deleted; a missing post looks the same', async () => {
  const res = await del(login('99'), '7');
  assert.equal(res.status, 404);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, 'Mine <b>');
  assert.equal((await del(login('41'), '8')).status, 404);
  assert.equal(rows.length, 1);
});

test('pressing it twice: the second press finds nothing and shows the 404 page', async () => {
  const sid = login('41');
  assert.equal((await del(sid, '7')).status, 303);
  assert.equal((await del(sid, '7')).status, 404);
});

test('bad ids give 404 and never reach the database', async () => {
  for (const bad of ['abc', '05', '1234567890123456']) {
    assert.equal((await del(login(), bad)).status, 404, bad);
  }
  assert.deepEqual(deletes, []);
  assert.equal(rows.length, 1);
});

test('a user id or post id in the form is ignored: only the address and the signed-in person count', async () => {
  const res = await del(login('99'), '7', { user_id: '41', id: '7', post_id: '7' });
  assert.equal(res.status, 404);
  assert.deepEqual(deletes, [['7', '99']]);
  assert.equal(rows.length, 1);
});

test('without a CSRF token nothing is deleted', async () => {
  const res = await del(login('41'), '7', {}, { withToken: false });
  assert.equal(res.status, 403);
  assert.deepEqual(deletes, []);
  assert.equal(rows.length, 1);
});

test('a database error gives the generic 500 page with no details', async () => {
  deleteError = new Error('secret connection detail');
  const res = await del(login('41'), '7');
  assert.equal(res.status, 500);
  assert.doesNotMatch(await res.text(), /secret connection detail/);
});

test('GET on the delete address only shows the page: it never deletes', async () => {
  await getPage(login('41'), '/posts/7/delete');
  assert.deepEqual(deletes, []);
  assert.equal(rows.length, 1);
});

// ---- the button on My posts ------------------------------------------------

test('My posts: every row has a Delete link to the confirmation page (not a form that deletes at once)', async () => {
  rows = [freshRow(), freshRow({ id: '8', title: 'Published one', status: 'published', published_at: new Date() })];
  const html = await (await getPage(login('41'), '/write/posts')).text();
  assert.match(html, /href="\/posts\/7\/delete"[^>]*>Delete/);
  assert.match(html, /href="\/posts\/8\/delete"[^>]*>Delete/);
  assert.doesNotMatch(html, /<form action="\/posts\/\d+\/delete"/);
});
