'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  hashPassword, verifyPassword, needsRehash, MAX_PASSWORD_LENGTH, DEFAULT_PARAMS,
} = require('../lib/password');

// Cheap settings keep most tests fast. One test uses the real defaults.
const FAST = { N: 1024, r: 8, p: 1 };

test('hash then verify with the default settings', async () => {
  const hash = await hashPassword('correct horse battery');
  assert.match(hash, /^scrypt\$32768\$8\$3\$[^$]+\$[^$]+$/);
  assert.equal(await verifyPassword('correct horse battery', hash), true);
  assert.equal(await verifyPassword('correct horse batterz', hash), false);
});

test('the stored value never contains the password', async () => {
  const hash = await hashPassword('s3cret-value', FAST);
  assert.ok(!hash.includes('s3cret-value'));
});

test('same password gives a different hash each time (random salt)', async () => {
  const a = await hashPassword('same-password', FAST);
  const b = await hashPassword('same-password', FAST);
  assert.notEqual(a, b);
  assert.equal(await verifyPassword('same-password', a), true);
  assert.equal(await verifyPassword('same-password', b), true);
});

test('Amharic passwords work', async () => {
  const hash = await hashPassword('ቅኔ-ቤት-2026', FAST);
  assert.equal(await verifyPassword('ቅኔ-ቤት-2026', hash), true);
  assert.equal(await verifyPassword('ቅኔ-ቤት-2027', hash), false);
});

test('visually identical Unicode forms match (NFKC)', async () => {
  const hash = await hashPassword('caf\u00e9-pass', FAST);          // é as one character
  assert.equal(await verifyPassword('cafe\u0301-pass', hash), true); // e + combining accent
});

test('empty, non-string and over-long passwords are refused', async () => {
  await assert.rejects(() => hashPassword('', FAST));
  await assert.rejects(() => hashPassword(null, FAST));
  await assert.rejects(() => hashPassword('x'.repeat(MAX_PASSWORD_LENGTH + 1), FAST));
  await hashPassword('x'.repeat(MAX_PASSWORD_LENGTH), FAST); // exactly at the limit is fine
  const hash = await hashPassword('ok-password', FAST);
  assert.equal(await verifyPassword('', hash), false);
  assert.equal(await verifyPassword(undefined, hash), false);
  assert.equal(await verifyPassword('x'.repeat(MAX_PASSWORD_LENGTH + 1), hash), false);
});

test('malformed or tampered stored values return false and never throw', async () => {
  const good = await hashPassword('ok-password', FAST);
  const [, , , , salt, key] = good.split('$');
  const bad = [
    null, undefined, '', 'plain-text', 'scrypt$1$2$3',
    `bcrypt$1024$8$1$${salt}$${key}`,
    `scrypt$1000$8$1$${salt}$${key}`,        // N not a power of two
    `scrypt$1024$8$1$${salt}$AAAA`,           // wrong key length
    `scrypt$1024$8$1$$${key}`,                // empty salt
    `scrypt$${2 ** 40}$8$1$${salt}$${key}`,   // absurd cost, must not be computed
    `scrypt$1024$8$99$${salt}$${key}`,        // p above the ceiling
  ];
  for (const value of bad) {
    assert.equal(await verifyPassword('ok-password', value), false, String(value));
  }
});

test('a changed hash no longer verifies', async () => {
  const good = await hashPassword('ok-password', FAST);
  const parts = good.split('$');
  const flipped = Buffer.from(parts[5], 'base64');
  flipped[0] ^= 1;
  parts[5] = flipped.toString('base64');
  assert.equal(await verifyPassword('ok-password', parts.join('$')), false);
});

test('needsRehash flags weaker or unreadable hashes only', async () => {
  const weak = await hashPassword('ok-password', FAST);
  const current = await hashPassword('ok-password');
  assert.equal(needsRehash(weak), true);
  assert.equal(needsRehash(current), false);
  assert.equal(needsRehash('garbage'), true);
  assert.deepEqual(DEFAULT_PARAMS, { N: 32768, r: 8, p: 3 });
});
