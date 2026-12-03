'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { navItemsFor } = require('../lib/nav');

test('signed out: the last item is "Sign in" and points to /login; the others are unchanged', () => {
  const items = navItemsFor(null);
  assert.deepEqual(items.map((i) => i.href), ['/', '/categories', '/write', '/login']);
  assert.equal(items.at(-1).key, 'nav.signIn');
});

test('signed in: the last item is "Account" and points to /account', () => {
  const items = navItemsFor({ id: 1 });
  assert.deepEqual(items.map((i) => i.href), ['/', '/categories', '/write', '/account']);
  assert.equal(items.at(-1).key, 'nav.account');
});

test('the login item is current on /login and /register; the account item on /account', () => {
  const signedOut = navItemsFor(null).at(-1);
  assert.equal(signedOut.match('/login'), true);
  assert.equal(signedOut.match('/register'), true);
  assert.equal(signedOut.match('/account'), false);
  const signedIn = navItemsFor({ id: 1 }).at(-1);
  assert.equal(signedIn.match('/account'), true);
  assert.equal(signedIn.match('/login'), false);
});

test('every item has an icon that exists in the icon sprite', () => {
  const fs = require('node:fs');
  const sprite = fs.readFileSync(require('node:path').join(__dirname, '../views/partials/icons.ejs'), 'utf8');
  for (const item of [...navItemsFor(null), ...navItemsFor({ id: 1 })]) {
    assert.match(sprite, new RegExp(`id="i-${item.icon}"`), item.icon);
  }
});

test('the same list is reused, not rebuilt per request', () => {
  assert.equal(navItemsFor(null), navItemsFor(undefined));
  assert.equal(navItemsFor({ id: 1 }), navItemsFor({ id: 2 }));
});
