'use strict';

// T6.4: delivery URL helper (no Express needed).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { deliveryUrl, deliverySrcset, WIDTHS } = require('../lib/cloudinary');

const stored = 'https://res.cloudinary.com/demo/image/upload/v1733200000/qinebet/covers/abc123.jpg';

test('adds automatic format and quality and a width cap after /upload/', () => {
  assert.equal(deliveryUrl(stored, 640), 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,c_limit,w_640/v1733200000/qinebet/covers/abc123.jpg');
  assert.match(deliveryUrl(stored), /w_960/);
});

test('only the listed widths are allowed', () => {
  for (const w of [0, 100, 641, '640', NaN, undefined === 1, -1, 99999]) assert.equal(deliveryUrl(stored, w), '', String(w));
});

test('anything that is not a https Cloudinary upload URL gives an empty string', () => {
  for (const u of [
    null, undefined, '', 42, {}, ['x'],
    'http://res.cloudinary.com/demo/image/upload/v1/a.jpg',
    'https://evil.example/demo/image/upload/v1/a.jpg',
    'https://res.cloudinary.com.evil.example/demo/image/upload/v1/a.jpg',
    'https://res.cloudinary.com/demo/video/upload/v1/a.jpg',
    'https://res.cloudinary.com/demo/image/upload/v1/a.jpg"onerror="x',
    'https://res.cloudinary.com/demo/image/upload/v1/a b.jpg',
    'https://res.cloudinary.com/demo/image/upload/v1/a.jpg?x=1',
    'javascript:alert(1)',
  ]) assert.equal(deliveryUrl(u), '', String(u));
});

test('srcset lists every width, and is empty for a bad URL', () => {
  const set = deliverySrcset(stored);
  assert.equal(set.split(', ').length, WIDTHS.length);
  for (const w of WIDTHS) assert.ok(set.includes(` ${w}w`) || set.endsWith(` ${w}w`));
  assert.equal(deliverySrcset('nope'), '');
});
