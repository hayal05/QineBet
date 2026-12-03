'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../app');

let server;
let base;

before(async () => {
  const app = createApp({ pool: { query: async () => ({ rows: [] }) } });
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

test('no UI string is missing from the strings file', async () => {
  for (const url of ['/', '/?lang=am', '/categories', '/nope', '/verify-email', '/login', '/account', '/forgot-password']) {
    const html = await (await fetch(`${base}${url}`)).text();
    assert.doesNotMatch(html, /\[(nav|filter|post|section|form|footer|site|error|auth|account|email|home|pager|categories|author)\.[a-zA-Z.]+\]/, url);
  }
});

test('the sample pages are gone (T7.8)', async () => {
  for (const url of ['/sample', '/sample/article']) {
    assert.equal((await fetch(`${base}${url}`)).status, 404, url);
  }
  const root = path.join(__dirname, '..');
  assert.ok(!fs.existsSync(path.join(root, 'public/img/sample-cover.svg')));
  assert.ok(!fs.existsSync(path.join(root, 'views/pages/sample.ejs')));
  assert.ok(!fs.existsSync(path.join(root, 'views/pages/article.ejs')));
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'public/css/main.css'), 'utf8'), /sample-cover/);
});

test('unknown paths render the styled 404', async () => {
  const res = await fetch(`${base}/nope`);
  assert.equal(res.status, 404);
  assert.match(await res.text(), /Page not found/);
});

test('fonts are served with long-lived cache headers', async () => {
  const res = await fetch(`${base}/fonts/literata-latin-400-normal.woff2`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control'), /immutable/);
});

test('every font file referenced by the CSS exists', () => {
  const css = fs.readFileSync(path.join(__dirname, '../public/css/main.css'), 'utf8');
  for (const [, file] of css.matchAll(/url\((\/fonts\/[^)]+)\)/g)) {
    assert.ok(fs.existsSync(path.join(__dirname, '../public', file)), file);
  }
});

