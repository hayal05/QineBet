'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { findPublicProfile } = require('../db/users');

const people = {
  '5': { id: '5', display_name: 'Meaza <b>G.</b>', bio: 'I write poems.\nAnd essays <script>x</script>', created_at: new Date('2026-06-15T10:00:00Z') },
  '6': { id: '6', display_name: 'ሜአዛ ግርማ', bio: '', created_at: new Date('2026-01-31T23:30:00Z') },
};
const sessions = new Map();
const queries = [];
const pool = {
  query: async (sql, params) => {
    queries.push({ sql, params });
    if (/^SELECT id, display_name, bio, created_at FROM users/.test(sql)) return { rows: people[params[0]] ? [people[params[0]]] : [] };
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    return { rows: [] };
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

test('a profile shows the name, join month and bio, escaped, never the email', async () => {
  const res = await fetch(`${base}/users/5`);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /<h1 id="profile-h">Meaza &lt;b&gt;G\.&lt;\/b&gt;<\/h1>/);
  assert.match(html, /Member since June 2026/);
  assert.match(html, /<p class="bio">I write poems\.\nAnd essays &lt;script&gt;x&lt;\/script&gt;<\/p>/);
  assert.doesNotMatch(html, /<script>x/);
  assert.doesNotMatch(html, /@/);
  assert.doesNotMatch(html, /\[(nav|profile|account|form|site|footer)\.[a-zA-Z.]+\]/);
});

test('the profile shows an initial-letter avatar next to the name, hidden from screen readers', async () => {
  const html = await (await fetch(`${base}/users/6`)).text();
  assert.match(html, /<span class="avatar avatar-lg" aria-hidden="true">ሜ<\/span>\s*<h1 id="profile-h">ሜአዛ ግርማ<\/h1>/);
  assert.doesNotMatch(html, /<img/);
});

test('the avatar letter is escaped and comes from the first letter, not from markup', async () => {
  const html = await (await fetch(`${base}/users/5`)).text(); // name "Meaza <b>G.</b>"
  assert.match(html, /<span class="avatar avatar-lg" aria-hidden="true">M<\/span>/);
  people['7'] = { id: '7', display_name: '<<<', bio: '', created_at: new Date('2026-06-15T10:00:00Z') };
  const odd = await (await fetch(`${base}/users/7`)).text();
  assert.match(odd, /aria-hidden="true">&lt;<\/span>/);
  assert.doesNotMatch(odd, /aria-hidden="true"><<\/span>/);
});

test('the join month uses UTC, not the server time zone', async () => {
  assert.match(await (await fetch(`${base}/users/6`)).text(), /Member since January 2026/);
});

test('Amharic names show, and an empty bio shows a gentle line (not an empty paragraph)', async () => {
  const html = await (await fetch(`${base}/users/6`)).text();
  assert.match(html, /<h1 id="profile-h">ሜአዛ ግርማ<\/h1>/);
  assert.match(html, /This person has not written a bio yet\./);
  assert.doesNotMatch(html, /class="bio"/);
});

test('the page is public (cached a minute, varies by cookie, indexable), and the edit/account link is only for the owner', async () => {
  const res = await fetch(`${base}/users/5`);
  const html = await res.text();
  assert.equal(res.headers.get('cache-control'), 'public, max-age=60');
  assert.match(res.headers.get('vary'), /Cookie/i);
  assert.doesNotMatch(html, /name="robots" content="noindex"/);
  assert.doesNotMatch(html, /Back to your account/);
});

test('the owner sees a way back to their account and their own empty-bio wording', async () => {
  sessions.set(require('../lib/tokens').hashToken('t'.repeat(43)), { id: '6', email: 'o@example.com', display_name: 'ሜአዛ ግርማ', role: 'member', email_verified_at: null });
  const html = await (await fetch(`${base}/users/6`, { headers: { cookie: `qb_sid=${'t'.repeat(43)}` } })).text();
  assert.match(html, /Back to your account/);
  assert.match(html, /You have not written a bio yet\./);
  const other = await (await fetch(`${base}/users/5`, { headers: { cookie: `qb_sid=${'t'.repeat(43)}` } })).text();
  assert.doesNotMatch(other, /Back to your account/);
});

test('unknown, malformed and oversized ids give the styled 404', async () => {
  for (const id of ['999', '0', '-1', '01', 'abc', '1.5', '1e3', '9'.repeat(16), '%20', '5%20']) {
    const res = await fetch(`${base}/users/${id}`);
    assert.equal(res.status, 404, id);
    assert.match(await res.text(), /Page not found/, id);
  }
});

test('findPublicProfile checks the id before the database and selects no private column', async () => {
  const calls = [];
  const fake = { query: async (sql, params) => { calls.push({ sql, params }); return { rows: [{ id: '1' }] }; } };
  for (const bad of [undefined, null, 5, '', '0', '007', 'x', '1'.repeat(16), ['1']]) assert.equal(await findPublicProfile(fake, bad), null);
  assert.equal(calls.length, 0);
  await findPublicProfile(fake, '123456789012345');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].params, ['123456789012345']);
  assert.doesNotMatch(calls[0].sql, /email|password_hash|role/);
});
