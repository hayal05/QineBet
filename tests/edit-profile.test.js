'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { hashToken } = require('../lib/tokens');
const { validateProfile, MAX_BIO } = require('../lib/validate');

const stored = { id: '12', display_name: 'Old Name', bio: 'Old bio <i>x</i>\nsecond line' };
const updates = [];
const sessions = new Map();
const pool = {
  query: async (sql, params) => {
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    if (/^SELECT id, display_name, bio, created_at FROM users/.test(sql)) return { rows: params[0] === stored.id ? [{ ...stored, created_at: new Date() }] : [] };
    if (/^UPDATE users SET display_name/.test(sql)) { updates.push(params); return { rowCount: params[0] === stored.id ? 1 : 0, rows: [] }; }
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

function login(user) {
  const token = `${user.id}`.padEnd(43, 'a');
  sessions.set(hashToken(token), user);
  return token;
}
const verified = { id: '12', email: 'v@example.com', display_name: 'Old Name', role: 'member', email_verified_at: new Date() };
const unverified = { ...verified, email_verified_at: null };

async function postEdit(sid, fields, { withToken = true } = {}) {
  const cookie = sid ? `qb_sid=${sid}` : '';
  const page = await fetch(`${base}/account/edit`, { headers: { cookie }, redirect: 'manual' });
  const csrfCookie = (page.headers.getSetCookie().find((c) => c.startsWith('qb_csrf=')) || '').split(';')[0].replace('qb_csrf=', '');
  const html = await page.text();
  const csrf = (/name="_csrf" value="([^"]+)"/.exec(html) || [])[1] || csrfCookie || 'x';
  return fetch(`${base}/account/edit`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `${cookie}; qb_csrf=${csrf}` },
    body: new URLSearchParams(withToken ? { _csrf: csrf, ...fields } : fields),
  });
}

test('signed out: the form and the save both go to /login and nothing is saved', async () => {
  const get = await fetch(`${base}/account/edit`, { redirect: 'manual' });
  assert.equal(get.status, 303);
  assert.equal(get.headers.get('location'), '/login');
  const before = updates.length;
  const post = await postEdit(null, { display_name: 'Hacker', bio: '' });
  assert.ok([303, 403].includes(post.status));
  assert.equal(updates.length, before);
});

test('signed in but not confirmed: the form and the save are refused (403) and nothing is saved', async () => {
  const sid = login(unverified);
  const get = await fetch(`${base}/account/edit`, { headers: { cookie: `qb_sid=${sid}` } });
  assert.equal(get.status, 403);
  assert.match(await get.text(), /Confirm your email first/);
  const before = updates.length;
  const post = await postEdit(sid, { display_name: 'Sneaky', bio: 'x' });
  assert.equal(post.status, 403);
  assert.equal(updates.length, before);
});

test('confirmed: the form is prefilled from the database, escaped, not cached', async () => {
  const sid = login(verified);
  const res = await fetch(`${base}/account/edit`, { headers: { cookie: `qb_sid=${sid}` } });
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(html, /<form class="form" action="\/account\/edit" method="post">/);
  assert.match(html, /name="display_name"[^>]*maxlength="60"[^>]*value="Old Name"/);
  assert.match(html, /<textarea name="bio" rows="6" maxlength="500"[^>]*>Old bio &lt;i&gt;x&lt;\/i&gt;\nsecond line<\/textarea>/);
  assert.match(html, /name="_csrf"/);
  assert.doesNotMatch(html, /\[(nav|profile|account|form|site|footer)\.[a-zA-Z.]+\]/);
});

test('a valid save trims, turns CRLF into LF, updates only the signed-in person and redirects to their profile', async () => {
  const sid = login(verified);
  const before = updates.length;
  const res = await postEdit(sid, { display_name: '  Meaza ግርማ  ', bio: '  Line one\r\nLine two\r\n\r\nLine four  ' });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/users/12');
  assert.equal(updates.length, before + 1);
  assert.deepEqual(updates.at(-1), ['12', 'Meaza ግርማ', 'Line one\nLine two\n\nLine four']);
});

test('an id, role or email in the form is ignored: the signed-in person is always the one saved', async () => {
  const sid = login(verified);
  const res = await postEdit(sid, { display_name: 'Me', bio: '', id: '99', user_id: '99', role: 'admin', email: 'evil@example.com' });
  assert.equal(res.status, 303);
  assert.equal(updates.at(-1)[0], '12');
  assert.equal(updates.at(-1).length, 3, 'only id, name and bio reach the database');
});

test('an empty bio is allowed (clears it); an empty or too long name is not', async () => {
  const sid = login(verified);
  assert.equal((await postEdit(sid, { display_name: 'A', bio: '' })).status, 303);
  assert.equal(updates.at(-1)[2], '');
  const before = updates.length;
  for (const name of ['', '   ', 'x'.repeat(61), 'bad\u0007name']) {
    const res = await postEdit(sid, { display_name: name, bio: 'ok' });
    assert.equal(res.status, 400, JSON.stringify(name));
    assert.match(await res.text(), /Enter a name of 1 to 60 characters\./);
  }
  assert.equal(updates.length, before);
});

test('a bio over 500 characters is rejected with the typed text kept; exactly 500 (even with emoji) is accepted', async () => {
  const sid = login(verified);
  const before = updates.length;
  const tooLong = 'ሰ'.repeat(501);
  const bad = await postEdit(sid, { display_name: 'Kept Name', bio: tooLong });
  const html = await bad.text();
  assert.equal(bad.status, 400);
  assert.match(html, /Use no more than 500 characters/);
  assert.match(html, /value="Kept Name"/);
  assert.ok(html.includes(tooLong), 'the person does not lose their text');
  assert.equal(updates.length, before);
  assert.equal((await postEdit(sid, { display_name: 'Ok', bio: '😀'.repeat(500) })).status, 303);
  assert.equal((await postEdit(sid, { display_name: 'Ok', bio: 'ሰ'.repeat(500) })).status, 303);
});

test('a bio with control characters is rejected', async () => {
  const sid = login(verified);
  const res = await postEdit(sid, { display_name: 'Ok', bio: 'hello\u0000world' });
  assert.equal(res.status, 400);
});

test('saving without a CSRF token is rejected and saves nothing', async () => {
  const sid = login(verified);
  const before = updates.length;
  const res = await postEdit(sid, { display_name: 'No Token', bio: '' }, { withToken: false });
  assert.equal(res.status, 403);
  assert.equal(updates.length, before);
});

test('the profile page offers Edit to a confirmed owner only', async () => {
  const sid = login(verified);
  const own = await (await fetch(`${base}/users/12`, { headers: { cookie: `qb_sid=${sid}` } })).text();
  assert.match(own, /<a href="\/account\/edit">Edit your profile<\/a>/);
  const uSid = login({ ...unverified, id: '12' });
  const unconfirmed = await (await fetch(`${base}/users/12`, { headers: { cookie: `qb_sid=${uSid}` } })).text();
  assert.doesNotMatch(unconfirmed, /account\/edit/);
  assert.doesNotMatch(await (await fetch(`${base}/users/12`)).text(), /account\/edit/);
});

test('validateProfile: counts characters, normalises line breaks, never returns a password', () => {
  assert.deepEqual(validateProfile({ display_name: ' A ', bio: 'a\r\nb\rc' }), { values: { display_name: 'A', bio: 'a\nb\nc' }, errors: {} });
  assert.equal(MAX_BIO, 500);
  assert.deepEqual(validateProfile(undefined).errors, { display_name: 'form.errorDisplayName' });
  assert.deepEqual(validateProfile({ display_name: ['x'], bio: 5 }).errors, { display_name: 'form.errorDisplayName' });
  assert.equal(validateProfile({ display_name: 'A', bio: 'x'.repeat(501) }).errors.bio, 'form.errorBio');
  assert.equal(validateProfile({ display_name: 'A', bio: 'tab\there' }).errors.bio, 'form.errorBio');
});
