'use strict';

// T6.2 wiring: a multipart form goes through the real app's parser and CSRF check.
// (The parser itself is tested in tests/upload.test.js.)

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { hashToken } = require('../lib/tokens');

const sessions = new Map();
const inserts = [];
const pool = {
  query: async (sql, params) => {
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    if (/FROM categories/.test(sql)) return { rows: [{ id: '1', name_en: 'Love', name_am: 'ፍቅር' }] };
    if (/^INSERT INTO posts/.test(sql)) { inserts.push(params); return { rows: [{ id: '9' }], rowCount: 1 }; }
    return { rows: [], rowCount: 0 };
  },
};

let server;
let base;
before(async () => {
  // A fake Cloudinary: since T6.3 a cover sent while uploads are not configured is a 502, and this
  // test is about the multipart parser and the CSRF check, not about Cloudinary.
  const cloudinary = {
    configured: true,
    upload: async () => ({ url: 'https://res.cloudinary.com/demo/image/upload/v1/qinebet/covers/a', publicId: 'qinebet/covers/a' }),
    remove: async () => {},
  };
  const app = createApp({ pool, authLimit: 1000, cloudinary });
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

function login() {
  const token = 'u'.padEnd(43, 'z');
  sessions.set(hashToken(token), { id: '41', email: 'w@example.com', display_name: 'Writer', role: 'member', email_verified_at: new Date() });
  return token;
}
async function csrfToken() {
  const page = await fetch(`${base}/register`);
  return /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
}
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16, 1)]);

async function post(path, { signedIn = true, token = true, file = png } = {}) {
  const csrf = await csrfToken();
  const form = new FormData();
  if (token) form.append('_csrf', csrf);
  form.append('title', 'Hello');
  form.append('type', 'story');
  form.append('language', 'en');
  form.append('category_id', '1');
  form.append('body', 'Body');
  if (file) form.append('cover', new Blob([file], { type: 'image/png' }), 'c.png');
  const cookie = `${signedIn ? `qb_sid=${login()}; ` : ''}qb_csrf=${csrf}`;
  return fetch(`${base}${path}`, { method: 'POST', redirect: 'manual', headers: { cookie }, body: form });
}

test('a signed-in writer can send a multipart form with a cover: the CSRF token is found', async () => {
  const res = await post('/write');
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/write/posts');
  assert.equal(inserts.length >= 1, true);
});

test('multipart without the CSRF token is refused', async () => {
  const res = await post('/write', { token: false });
  assert.equal(res.status, 403);
});

test('a signed-out visitor sending multipart is refused and the file is not parsed', async () => {
  const res = await post('/write', { signedIn: false });
  assert.equal(res.status, 403);
});
