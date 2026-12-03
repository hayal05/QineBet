'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateRegistration } = require('../lib/validate');
const { createUser } = require('../db/users');

const ok = { display_name: 'Meaza', email: 'a@b.co', password: '12345678' };

test('a good form has no errors; values are trimmed and the email lowercased', () => {
  const r = validateRegistration({ display_name: '  Meaza  ', email: ' A@B.Co ', password: '12345678' });
  assert.deepEqual(r.errors, {});
  assert.deepEqual(r.values, { display_name: 'Meaza', email: 'a@b.co' });
  assert.equal(r.password, '12345678');
  assert.equal('password' in r.values, false);
});

test('display name: 1 to 60 characters, counted as characters, no control characters', () => {
  const name = (display_name) => validateRegistration({ ...ok, display_name }).errors.display_name;
  assert.equal(name(''), 'form.errorDisplayName');
  assert.equal(name('   '), 'form.errorDisplayName');
  assert.equal(name('a'.repeat(61)), 'form.errorDisplayName');
  assert.equal(name('a'.repeat(60)), undefined);
  assert.equal(name('ሰ'.repeat(60)), undefined);
  assert.equal(name('😀'.repeat(60)), undefined); // 60 characters, 120 UTF-16 units
  assert.equal(name('😀'.repeat(61)), 'form.errorDisplayName');
  assert.equal(name('bad\nname'), 'form.errorDisplayName');
  assert.equal(name('bad\u0000name'), 'form.errorDisplayName');
});

test('email: shape and length', () => {
  const email = (value) => validateRegistration({ ...ok, email: value }).errors.email;
  for (const bad of ['', 'plain', 'a@b', '@b.co', 'a@.co'.replace('.co', ''), 'a b@c.co', 'a@b c.co', `${'a'.repeat(250)}@b.co`]) {
    assert.equal(email(bad), 'form.errorEmail', JSON.stringify(bad));
  }
  for (const good of ['a@b.co', 'first.last+tag@sub.example.com']) assert.equal(email(good), undefined, good);
});

test('password: 8 to 128 characters', () => {
  const pw = (password) => validateRegistration({ ...ok, password }).errors.password;
  assert.equal(pw(''), 'form.errorPasswordShort');
  assert.equal(pw('1234567'), 'form.errorPasswordShort');
  assert.equal(pw('12345678'), undefined);
  assert.equal(pw('x'.repeat(128)), undefined);
  assert.equal(pw('x'.repeat(129)), 'form.errorPasswordLong');
});

test('missing, non-string and array fields are errors, not crashes', () => {
  for (const body of [undefined, null, {}, 'str', { display_name: ['a', 'b'], email: ['a@b.co'], password: ['12345678'] }, { display_name: 1, email: 2, password: 3 }]) {
    const r = validateRegistration(body);
    assert.deepEqual(Object.keys(r.errors).sort(), ['display_name', 'email', 'password']);
  }
});

test('createUser returns the id, null for a duplicate email, and rethrows anything else', async () => {
  const insert = { email: 'a@b.co', passwordHash: 'h', displayName: 'A' };
  assert.equal(await createUser({ query: async () => ({ rows: [{ id: 42 }] }) }, insert), 42);
  const dup = { query: async () => { throw Object.assign(new Error('dup'), { code: '23505', constraint: 'users_email_lower_key' }); } };
  assert.equal(await createUser(dup, insert), null);
  const otherUnique = { query: async () => { throw Object.assign(new Error('x'), { code: '23505', constraint: 'something_else' }); } };
  await assert.rejects(createUser(otherUnique, insert), /x/);
  const down = { query: async () => { throw new Error('db down'); } };
  await assert.rejects(createUser(down, insert), /db down/);
});
