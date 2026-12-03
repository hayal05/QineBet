'use strict';

// T6.5: the old cover image is removed from Cloudinary when it is replaced and when the post is deleted.
// Through the real app with a fake database and a fake Cloudinary. The removal is best effort: whatever
// Cloudinary does, the person's save or delete still works. The helper itself is in
// tests/cloudinary.test.js and the delete query in tests/delete-db.test.js.

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { hashToken } = require('../lib/tokens');

const sessions = new Map();
let oldCoverId; // what the fake database says the post's cover was before this save (null: none)
let coverRows; // rows the cover UPDATE answers with; null means "answer with the old id"
let coverError = null;
let deleteRows;
const removed = []; // public ids the fake Cloudinary was asked to remove
let removeBehaviour; // 'ok' | 'reject' | 'throw'
let uploadError = null;
const logged = [];
const realError = console.error;

const pool = {
  query: async (sql, params) => {
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    if (/FROM categories/.test(sql)) return { rows: [{ id: '1', name_en: 'Love', name_am: 'ፍቅር' }] };
    if (/^INSERT INTO posts/.test(sql)) return { rows: [{ id: '9' }] };
    if (/^UPDATE posts p SET cover_url/.test(sql)) {
      if (coverError) throw coverError;
      return { rows: coverRows === null ? [{ old_public_id: oldCoverId }] : coverRows };
    }
    if (/^UPDATE posts SET title/.test(sql)) return { rows: [{ id: params[0] }] };
    if (/^DELETE FROM posts/.test(sql)) {
      // only the owner (user 41) of post 7 can delete it
      return { rows: params[0] === '7' && params[1] === '41' ? deleteRows : [] };
    }
    return { rows: [] };
  },
};

let uploadCount = 0;
function makeCloudinary(configured = true) {
  return {
    configured,
    upload: async () => {
      if (uploadError) throw uploadError;
      uploadCount += 1;
      return { url: `https://res.cloudinary.com/demo/image/upload/v1/qinebet/covers/new${uploadCount}.jpg`, publicId: `qinebet/covers/new${uploadCount}` };
    },
    remove: (publicId) => {
      removed.push(publicId);
      if (removeBehaviour === 'throw') throw new Error('sync boom secret-detail');
      if (removeBehaviour === 'reject') return Promise.reject(new Error('Cloudinary refused to remove the image (HTTP 500)'));
      return Promise.resolve();
    },
  };
}

let server;
let base;
let unconfigured;
let unconfiguredBase;
before(async () => {
  server = createApp({ pool, authLimit: 1000, cloudinary: makeCloudinary(true) }).listen(0);
  unconfigured = createApp({ pool, authLimit: 1000, cloudinary: makeCloudinary(false) }).listen(0);
  await Promise.all([new Promise((r) => server.once('listening', r)), new Promise((r) => unconfigured.once('listening', r))]);
  base = `http://127.0.0.1:${server.address().port}`;
  unconfiguredBase = `http://127.0.0.1:${unconfigured.address().port}`;
});
after(() => {
  console.error = realError;
  return Promise.all([new Promise((r) => server.close(r)), new Promise((r) => unconfigured.close(r))]);
});
beforeEach(() => {
  oldCoverId = null; coverRows = null; coverError = null;
  deleteRows = [{ id: '7', cover_public_id: null }];
  removed.length = 0; removeBehaviour = 'ok'; uploadError = null; uploadCount = 0;
  logged.length = 0;
  console.error = (...args) => { logged.push(args.join(' ')); };
});

let counter = 0;
function login(id = '41') {
  const token = `r${counter += 1}`.padEnd(43, 'z');
  sessions.set(hashToken(token), { id, email: 'w@example.com', display_name: 'Writer', role: 'member', email_verified_at: new Date() });
  return token;
}

const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);

async function csrfFor(baseUrl) {
  const page = await fetch(`${baseUrl}/register`);
  return /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
}

// Saves an edit of post 7 as the browser does: multipart, _csrf first, the file last.
async function edit({ file = jpeg(), baseUrl = base, user = '41' } = {}) {
  const sid = login(user);
  const csrf = await csrfFor(baseUrl);
  const form = new FormData();
  form.set('_csrf', csrf);
  for (const [k, v] of Object.entries({ title: 'A title', type: 'poem', language: 'en', category_id: '1', body: 'line one\nline two' })) form.set(k, v);
  if (file) form.set('cover', new Blob([file], { type: 'application/octet-stream' }), 'cover.jpg');
  return fetch(`${baseUrl}/posts/7/edit`, { method: 'POST', redirect: 'manual', headers: { cookie: `qb_sid=${sid}; qb_csrf=${csrf}` }, body: form });
}

async function createPost({ file = jpeg() } = {}) {
  const sid = login('41');
  const csrf = await csrfFor(base);
  const form = new FormData();
  form.set('_csrf', csrf);
  for (const [k, v] of Object.entries({ title: 'A title', type: 'poem', language: 'en', category_id: '1', body: 'line one\nline two' })) form.set(k, v);
  if (file) form.set('cover', new Blob([file], { type: 'application/octet-stream' }), 'cover.jpg');
  return fetch(`${base}/write`, { method: 'POST', redirect: 'manual', headers: { cookie: `qb_sid=${sid}; qb_csrf=${csrf}` }, body: form });
}

async function del(user = '41', baseUrl = base, postId = '7') {
  const sid = login(user);
  const csrf = await csrfFor(baseUrl);
  return fetch(`${baseUrl}/posts/${postId}/delete`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_sid=${sid}; qb_csrf=${csrf}` },
    body: new URLSearchParams({ _csrf: csrf }),
  });
}

// ---- replacing a cover --------------------------------------------------------------------------

test('replacing a cover removes the old image, and only the old one', async () => {
  oldCoverId = 'qinebet/covers/old1';
  const res = await edit();
  assert.equal(res.status, 303);
  assert.deepEqual(removed, ['qinebet/covers/old1']);
});

test('the first cover of a post has nothing to remove', async () => {
  oldCoverId = null;
  const res = await edit();
  assert.equal(res.status, 303);
  assert.deepEqual(removed, []);
});

test('saving an edit without a file keeps the cover: nothing is uploaded or removed', async () => {
  oldCoverId = 'qinebet/covers/old1';
  const res = await edit({ file: null });
  assert.equal(res.status, 303);
  assert.deepEqual(removed, []);
});

test('if the old and the new id were ever the same, the image is not removed', async () => {
  oldCoverId = 'qinebet/covers/new1'; // the fake upload's first id
  const res = await edit();
  assert.equal(res.status, 303);
  assert.deepEqual(removed, []);
});

test('a new post with a cover removes nothing', async () => {
  const res = await createPost();
  assert.equal(res.status, 303);
  assert.deepEqual(removed, []);
});

test('if Cloudinary refuses the upload, nothing is removed (the old image stays in use)', async () => {
  oldCoverId = 'qinebet/covers/old1';
  uploadError = new Error('Cloudinary refused the image (HTTP 401)');
  const res = await edit();
  assert.equal(res.status, 502);
  assert.deepEqual(removed, []);
});

test('if the database fails after the upload, the new image is removed and the old one stays', async () => {
  oldCoverId = 'qinebet/covers/old1';
  coverError = new Error('db down');
  const res = await edit();
  assert.equal(res.status, 502);
  assert.deepEqual(removed, ['qinebet/covers/new1']);
});

test('if no post of the person matched the cover update, the new image is removed', async () => {
  coverRows = [];
  const res = await edit();
  assert.equal(res.status, 303);
  assert.deepEqual(removed, ['qinebet/covers/new1']);
});

test('a refused removal never fails the save: still the redirect, reason logged without details', async () => {
  oldCoverId = 'qinebet/covers/old1';
  removeBehaviour = 'reject';
  const res = await edit();
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/write/posts');
  assert.deepEqual(removed, ['qinebet/covers/old1']);
  await new Promise((r) => setImmediate(r));
  assert.ok(logged.some((l) => /Cover removal failed/.test(l)));
});

test('a removal that throws at once never fails the save either', async () => {
  oldCoverId = 'qinebet/covers/old1';
  removeBehaviour = 'throw';
  const res = await edit();
  assert.equal(res.status, 303);
  assert.ok(logged.some((l) => /Cover removal failed/.test(l)));
});

// ---- deleting a post -----------------------------------------------------------------------------

test('deleting a post with a cover removes its image', async () => {
  deleteRows = [{ id: '7', cover_public_id: 'qinebet/covers/abc' }];
  const res = await del();
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/write/posts');
  assert.deepEqual(removed, ['qinebet/covers/abc']);
});

test('deleting a post without a cover removes nothing', async () => {
  const res = await del();
  assert.equal(res.status, 303);
  assert.deepEqual(removed, []);
});

test('someone else\'s post: 404, nothing deleted, so no image is removed', async () => {
  deleteRows = [{ id: '7', cover_public_id: 'qinebet/covers/abc' }];
  const res = await del('99');
  assert.equal(res.status, 404);
  assert.deepEqual(removed, []);
});

test('a missing post or a second press: 404 and no removal', async () => {
  deleteRows = [{ id: '7', cover_public_id: 'qinebet/covers/abc' }];
  assert.equal((await del('41', base, '8')).status, 404);
  assert.deepEqual(removed, []);
});

test('a failing removal never stops the delete: still the redirect', async () => {
  deleteRows = [{ id: '7', cover_public_id: 'qinebet/covers/abc' }];
  removeBehaviour = 'reject';
  const res = await del();
  assert.equal(res.status, 303);
  assert.deepEqual(removed, ['qinebet/covers/abc']);
  await new Promise((r) => setImmediate(r));
  assert.ok(logged.some((l) => /Cover removal failed/.test(l)));
});

test('when Cloudinary is not configured, deleting still works and nothing is called', async () => {
  deleteRows = [{ id: '7', cover_public_id: 'qinebet/covers/abc' }];
  const res = await del('41', unconfiguredBase);
  assert.equal(res.status, 303);
  assert.deepEqual(removed, []);
});
