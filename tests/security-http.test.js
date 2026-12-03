'use strict';

// T12: the same decisions checked through the real app (needs Express). See also tests/security.test.js.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');


const { createApp } = require('../app');
let server;
let base;
const pool = { query: async () => ({ rows: [] }) };
before(async () => {
  const app = createApp({ pool, appUrl: 'https://qinebet.example', authLimit: 1000 });
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

test('the content security policy refuses inline styles and scripts and allows Cloudinary images', async () => {
  const res = await fetch(`${base}/`);
  const csp = res.headers.get('content-security-policy');
  assert.ok(csp, 'a policy is sent');
  const dir = (name) => (csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) || '');
  assert.ok(!/unsafe-inline|unsafe-eval/.test(dir('style-src')), dir('style-src'));
  assert.ok(!/unsafe-inline|unsafe-eval/.test(dir('script-src')), dir('script-src'));
  assert.match(dir('img-src'), /https:\/\/res\.cloudinary\.com/);
  assert.match(dir('frame-ancestors'), /'self'/);
  assert.match(dir('form-action'), /'self'/);
  assert.ok(res.headers.get('strict-transport-security'));
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('a malformed body gets a plain error page with no detail', async () => {
  const res = await fetch(`${base}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'x='.padEnd(200 * 1024, 'a'), // over the 100 KB limit for visitors
  });
  assert.ok([403, 413].includes(res.status), String(res.status));
  const text = await res.text();
  assert.ok(!/stack|at Object|node_modules|hunter2/i.test(text));
});

test('uploads: only JPEG, PNG and WebP by their first bytes; SVG and GIF are refused', () => {
  const { sniffImageType, MAX_COVER_BYTES } = require('../lib/upload');
  const pad = (b) => Buffer.concat([Buffer.from(b), Buffer.alloc(16)]);
  assert.equal(sniffImageType(pad([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(sniffImageType(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
  assert.equal(sniffImageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  assert.equal(sniffImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(sniffImageType(Buffer.from('GIF89a\0\0\0\0\0\0\0\0')), null);
  assert.equal(sniffImageType(Buffer.from('<?php echo 1; ?>')), null);
  assert.ok(MAX_COVER_BYTES <= 5 * 1024 * 1024);
});
