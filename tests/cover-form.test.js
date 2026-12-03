'use strict';

// T6.3: the cover field on the write form, through the real app with a fake database and a fake
// Cloudinary. Covers: field shown only when Cloudinary is configured, new post and edit with an image,
// refused files, an upload that fails after the text was saved, and nothing uploaded on form errors.

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { hashToken } = require('../lib/tokens');
const { setCover } = require('../db/posts');

const sessions = new Map();
const inserts = [];
const covers = []; // setCover calls: params
let uploads; // what the fake Cloudinary received
let uploadError = null;

const pool = {
  query: async (sql, params) => {
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    if (/FROM categories/.test(sql)) return { rows: [{ id: '1', name_en: 'Love', name_am: 'ፍቅር' }] };
    if (/^INSERT INTO posts/.test(sql)) { inserts.push(params); return { rows: [{ id: '9' }] }; }
    if (/^UPDATE posts p SET cover_url/.test(sql)) { covers.push(params); return { rows: [{ old_public_id: null }] }; }
    if (/^UPDATE posts SET title/.test(sql)) return { rows: [{ id: params[0] }] };
    return { rows: [] };
  },
};

const cloudinary = {
  configured: true,
  upload: async (file) => {
    uploads.push(file);
    if (uploadError) throw uploadError;
    return { url: 'https://res.cloudinary.com/demo/image/upload/qinebet/covers/abc.jpg', publicId: 'qinebet/covers/abc' };
  },
};

let server;
let base;
let unconfigured;
let unconfiguredBase;
before(async () => {
  server = createApp({ pool, authLimit: 1000, cloudinary }).listen(0);
  unconfigured = createApp({ pool, authLimit: 1000, cloudinary: { configured: false, upload: async () => { throw new Error('no'); } } }).listen(0);
  await Promise.all([new Promise((r) => server.once('listening', r)), new Promise((r) => unconfigured.once('listening', r))]);
  base = `http://127.0.0.1:${server.address().port}`;
  unconfiguredBase = `http://127.0.0.1:${unconfigured.address().port}`;
});
after(() => Promise.all([new Promise((r) => server.close(r)), new Promise((r) => unconfigured.close(r))]));
beforeEach(() => { inserts.length = 0; covers.length = 0; uploads = []; uploadError = null; });

let counter = 0;
function login() {
  const token = `c${counter += 1}`.padEnd(43, 'z');
  sessions.set(hashToken(token), { id: '41', email: 'w@example.com', display_name: 'Writer', role: 'member', email_verified_at: new Date() });
  return token;
}

const jpeg = (size = 64) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size, 1)]);

// Posts a multipart form like the browser does: _csrf first, text fields, the file last.
async function send(url, { fields = {}, file = null, baseUrl = base } = {}) {
  const sid = login();
  const page = await fetch(`${baseUrl}/register`);
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
  const form = new FormData();
  form.set('_csrf', csrf);
  const all = { title: 'A title', type: 'poem', language: 'en', category_id: '1', body: 'line one\nline two', ...fields };
  for (const [k, v] of Object.entries(all)) form.set(k, v);
  if (file) form.set('cover', new Blob([file], { type: 'application/octet-stream' }), 'cover.jpg');
  return fetch(`${baseUrl}${url}`, { method: 'POST', redirect: 'manual', headers: { cookie: `qb_sid=${sid}; qb_csrf=${csrf}` }, body: form });
}

async function getPage(url, baseUrl = base) {
  return fetch(`${baseUrl}${url}`, { headers: { cookie: `qb_sid=${login()}` } });
}

test('the write form has a multipart cover field, with the file input last', async () => {
  const html = await (await getPage('/write')).text();
  assert.match(html, /<form[^>]*enctype="multipart\/form-data"/);
  assert.match(html, /<input type="file" name="cover" accept="image\/jpeg,image\/png,image\/webp"/);
  assert.ok(html.indexOf('name="_csrf"') < html.indexOf('name="title"'));
  assert.ok(html.indexOf('name="body"') < html.indexOf('name="cover"'));
});

test('without Cloudinary the form has no cover field and stays a plain form', async () => {
  const html = await (await getPage('/write', unconfiguredBase)).text();
  assert.doesNotMatch(html, /name="cover"/);
  assert.doesNotMatch(html, /multipart/);
});

test('a new post with a JPEG: draft saved, image uploaded, only url and public id stored, then My posts', async () => {
  const res = await send('/write', { file: jpeg() });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/write/posts');
  assert.equal(inserts.length, 1);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].mimetype, 'image/jpeg');
  assert.ok(Buffer.isBuffer(uploads[0].buffer));
  assert.deepEqual(covers, [['9', '41', 'https://res.cloudinary.com/demo/image/upload/qinebet/covers/abc.jpg', 'qinebet/covers/abc']]);
});

test('a new post without a file: no upload and no cover query', async () => {
  const res = await send('/write');
  assert.equal(res.status, 303);
  assert.equal(uploads.length, 0);
  assert.equal(covers.length, 0);
});

test('the type comes from the bytes: a text file named .jpg is refused, nothing saved or uploaded', async () => {
  const res = await send('/write', { file: Buffer.from('this is not an image at all') });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /must be a JPEG, PNG or WebP/);
  assert.equal(inserts.length, 0);
  assert.equal(uploads.length, 0);
});

test('a file over 5 MB is refused with the size message and the typed text is shown again', async () => {
  const res = await send('/write', { file: jpeg(5 * 1024 * 1024 + 10), fields: { title: 'Kept title' } });
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.match(html, /too large/);
  assert.match(html, /value="Kept title"/);
  assert.equal(inserts.length, 0);
  assert.equal(uploads.length, 0);
});

test('a form with errors uploads nothing', async () => {
  const res = await send('/write', { file: jpeg(), fields: { title: '   ' } });
  assert.equal(res.status, 400);
  assert.equal(inserts.length, 0);
  assert.equal(uploads.length, 0);
});

test('if Cloudinary fails the draft is still saved and the edit form of that draft is shown (502, no details)', async () => {
  uploadError = new Error('Cloudinary refused the image (HTTP 401: secret-detail)');
  const res = await send('/write', { file: jpeg() });
  assert.equal(res.status, 502);
  const html = await res.text();
  assert.equal(inserts.length, 1);
  assert.equal(covers.length, 0);
  assert.match(html, /Your draft was saved, but the cover image could not be uploaded/);
  assert.match(html, /action="\/posts\/9\/edit"/);
  assert.doesNotMatch(html, /secret-detail/);
});

test('editing with a new image stores it for the signed-in person only', async () => {
  const res = await send('/posts/7/edit', { file: jpeg() });
  assert.equal(res.status, 303);
  assert.deepEqual(covers, [['7', '41', 'https://res.cloudinary.com/demo/image/upload/qinebet/covers/abc.jpg', 'qinebet/covers/abc']]);
});

test('editing without a file keeps the cover: no upload and no cover query', async () => {
  const res = await send('/posts/7/edit');
  assert.equal(res.status, 303);
  assert.equal(uploads.length, 0);
  assert.equal(covers.length, 0);
});

test('setCover: one UPDATE limited to the own post, returns the replaced public id, null for someone else\'s post', async () => {
  const calls = [];
  const fake = (rows) => ({ query: async (sql, params) => { calls.push({ sql, params }); return { rows }; } });
  assert.deepEqual(await setCover(fake([{ old_public_id: 'old/id' }]), '41', '7', { url: 'https://x/y.jpg', publicId: 'p' }), { oldPublicId: 'old/id' });
  assert.match(calls[0].sql, /WHERE p\.id = \$1 AND p\.user_id = \$2/);
  assert.deepEqual(calls[0].params, ['7', '41', 'https://x/y.jpg', 'p']);
  assert.equal(await setCover(fake([]), '99', '7', { url: 'https://x/y.jpg', publicId: 'p' }), null);
});
