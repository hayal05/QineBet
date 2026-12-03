'use strict';

// Real multipart requests against a tiny Express app with the real parser. Needs the
// dependencies installed.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { parseCover, sniffImageType, MAX_COVER_BYTES, UPLOAD_ERROR_KEYS } = require('../lib/upload');
const { t } = require('../lib/strings');

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 2)]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 0, 0, 0]), Buffer.from('WEBP'), Buffer.alloc(16, 3)]);
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(32)]);

let server;
let base;
before(async () => {
  const app = express();
  app.post('/up', parseCover(), (req, res) => {
    res.json({
      body: req.body,
      uploadError: req.uploadError || null,
      file: req.file ? { type: req.file.mimetype, size: req.file.size, inMemory: Buffer.isBuffer(req.file.buffer), onDisk: Boolean(req.file.path) } : null,
    });
  });
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

function send(parts) {
  const form = new FormData();
  for (const [name, value, filename, type] of parts) {
    if (Buffer.isBuffer(value)) form.append(name, new Blob([value], { type: type || 'application/octet-stream' }), filename);
    else form.append(name, value);
  }
  return fetch(`${base}/up`, { method: 'POST', body: form }).then((r) => r.json());
}

test('sniffImageType recognises JPEG, PNG and WebP by their bytes only', () => {
  assert.equal(sniffImageType(png), 'image/png');
  assert.equal(sniffImageType(jpg), 'image/jpeg');
  assert.equal(sniffImageType(webp), 'image/webp');
  for (const bad of [svg, gif, Buffer.alloc(0), Buffer.from('hello world, not an image'), 'text', null]) {
    assert.equal(sniffImageType(bad), null);
  }
});

test('accepts each allowed image and keeps it in memory', async () => {
  for (const [buf, type] of [[png, 'image/png'], [jpg, 'image/jpeg'], [webp, 'image/webp']]) {
    const r = await send([['_csrf', 'tok'], ['title', 'ሰላም'], ['cover', buf, 'x.bin']]);
    assert.equal(r.uploadError, null);
    assert.deepEqual(r.file, { type, size: buf.length, inMemory: true, onDisk: false });
    assert.equal(r.body.title, 'ሰላም');
    assert.equal(r.body._csrf, 'tok');
  }
});

test('the detected type wins over the name and the claimed type', async () => {
  const r = await send([['cover', png, 'photo.jpg', 'image/jpeg']]);
  assert.equal(r.file.type, 'image/png');
});

test('refuses SVG, GIF and disguised files, even named .png or claimed as image/png', async () => {
  for (const [buf, name, claimed] of [[svg, 'a.svg', 'image/svg+xml'], [svg, 'a.png', 'image/png'], [gif, 'a.gif', 'image/gif'], [Buffer.from('MZ-not-an-image-at-all'), 'a.png', 'image/png']]) {
    const r = await send([['_csrf', 'tok'], ['cover', buf, name, claimed]]);
    assert.equal(r.uploadError, 'bad_type');
    assert.equal(r.file, null);
    assert.equal(r.body._csrf, 'tok');
  }
});

test('refuses a file over the size limit, keeping the fields sent before it', async () => {
  const big = Buffer.concat([png, Buffer.alloc(MAX_COVER_BYTES)]);
  const r = await send([['_csrf', 'tok'], ['title', 'Kept'], ['cover', big, 'big.png', 'image/png']]);
  assert.equal(r.uploadError, 'too_large');
  assert.equal(r.file, null);
  assert.equal(r.body._csrf, 'tok');
  assert.equal(r.body.title, 'Kept');
});

test('a file exactly at the limit is accepted', async () => {
  const exact = Buffer.concat([png, Buffer.alloc(MAX_COVER_BYTES - png.length)]);
  assert.equal(exact.length, MAX_COVER_BYTES);
  const r = await send([['cover', exact, 'ok.png', 'image/png']]);
  assert.equal(r.uploadError, null);
  assert.equal(r.file.size, MAX_COVER_BYTES);
});

test('no file chosen is not an error', async () => {
  const withEmpty = await send([['_csrf', 'tok'], ['cover', Buffer.alloc(0), '']]);
  assert.equal(withEmpty.uploadError, null);
  assert.equal(withEmpty.file, null);
  const without = await send([['_csrf', 'tok'], ['title', 'No cover']]);
  assert.equal(without.uploadError, null);
  assert.equal(without.file, null);
  assert.equal(without.body.title, 'No cover');
});

test('a file in any other field name, or a second file, is refused', async () => {
  const other = await send([['avatar', png, 'a.png', 'image/png']]);
  assert.equal(other.uploadError, 'invalid');
  assert.equal(other.file, null);
  const two = await send([['cover', png, 'a.png', 'image/png'], ['cover', png, 'b.png', 'image/png']]);
  assert.equal(two.uploadError, 'invalid');
});

test('a long Amharic post body in a text field fits (up to 1 MB)', async () => {
  const body = 'ሰላም '.repeat(20000); // 100000 characters
  const r = await send([['_csrf', 'tok'], ['body', body]]);
  assert.equal(r.uploadError, null);
  assert.equal(r.body.body, body);
});

test('non-multipart requests pass through untouched', async () => {
  const r = await fetch(`${base}/up`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=1' }).then((x) => x.json());
  assert.equal(r.uploadError, null);
  assert.equal(r.file, null);
  assert.equal('body' in r, false, 'body is left for the urlencoded parser');
});

test('every error code has an interface string', () => {
  for (const key of Object.values(UPLOAD_ERROR_KEYS)) assert.notEqual(t(key), key);
});
