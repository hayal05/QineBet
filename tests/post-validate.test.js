'use strict';

// T5.5: the checks and the insert behind POST /write (no Express needed). The route itself is in
// tests/write-post.test.js; the guard rules are in tests/write-routes.test.js.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validatePost, MAX_TITLE, MAX_POST_BODY } = require('../lib/validate');
const { createDraft } = require('../db/posts');

const good = { title: 'My poem', type: 'poem', language: 'am', category_id: '3', body: 'line one\nline two' };

// ---- validatePost ----------------------------------------------------------

test('validatePost accepts a good form and returns cleaned values', () => {
  const { values, errors } = validatePost(good);
  assert.deepEqual(errors, {});
  assert.deepEqual(values, good);
});

test('validatePost cleans title and body before checking: spaces, line breaks, control characters', () => {
  const { values, errors } = validatePost({ ...good, title: '  Hello \r\n  world\u0007 ', body: 'a  \r\n\r\n\r\n\r\nb\u0000  ' });
  assert.deepEqual(errors, {});
  assert.equal(values.title, 'Hello world');
  assert.equal(values.body, 'a\n\nb');
});

test('validatePost: title is required and limited to 200 characters (counted as characters, not UTF-16 units)', () => {
  assert.equal(validatePost({ ...good, title: '' }).errors.title, 'form.errorPostTitle');
  assert.equal(validatePost({ ...good, title: ' \n\t ' }).errors.title, 'form.errorPostTitle');
  assert.equal(validatePost({ ...good, title: undefined }).errors.title, 'form.errorPostTitle');
  assert.equal(validatePost({ ...good, title: 'a'.repeat(MAX_TITLE) }).errors.title, undefined);
  assert.equal(validatePost({ ...good, title: 'a'.repeat(MAX_TITLE + 1) }).errors.title, 'form.errorPostTitle');
  assert.equal(validatePost({ ...good, title: '😀'.repeat(MAX_TITLE) }).errors.title, undefined); // 400 UTF-16 units, 200 characters
  assert.equal(validatePost({ ...good, title: 'ሀ'.repeat(MAX_TITLE) }).errors.title, undefined);
});

test('validatePost: an empty body is allowed for a draft; one over the limit is not', () => {
  assert.deepEqual(validatePost({ ...good, body: '' }).errors, {});
  assert.deepEqual(validatePost({ ...good, body: undefined }).errors, {});
  assert.deepEqual(validatePost({ ...good, body: 'x'.repeat(MAX_POST_BODY) }).errors, {});
  assert.equal(validatePost({ ...good, body: 'x'.repeat(MAX_POST_BODY + 1) }).errors.body, 'form.errorPostBody');
  assert.deepEqual(validatePost({ ...good, body: '😀'.repeat(MAX_POST_BODY) }).errors, {});
});

test('validatePost: type and language must be in the allowed lists', () => {
  for (const type of ['', 'novel', 'POEM', 'poem ', undefined, ['poem'], { a: 1 }]) assert.equal(validatePost({ ...good, type }).errors.type, 'form.errorPostType');
  for (const language of ['', 'fr', 'EN', 'en ', undefined, ['en']]) assert.equal(validatePost({ ...good, language }).errors.language, 'form.errorPostLanguage');
  for (const type of ['poem', 'story', 'essay']) assert.equal(validatePost({ ...good, type }).errors.type, undefined);
  for (const language of ['am', 'en']) assert.equal(validatePost({ ...good, language }).errors.language, undefined);
});

test('validatePost: category must be digits that fit a bigint, no leading zero', () => {
  for (const category_id of ['', '0', '01', '-1', '1.5', '1e3', 'abc', '1 or 1=1', '1234567890123456', '99999999999999999999', undefined, ['1'], { a: 1 }]) {
    assert.equal(validatePost({ ...good, category_id }).errors.category_id, 'form.errorPostCategory', JSON.stringify(category_id));
  }
  for (const category_id of ['1', '10', '999999999999999', ' 7 ']) assert.equal(validatePost({ ...good, category_id }).errors.category_id, undefined);
  assert.equal(validatePost({ ...good, category_id: ' 7 ' }).values.category_id, '7');
});

test('validatePost never throws on odd input and returns every error at once', () => {
  for (const input of [undefined, null, 'text', 5, [], { title: ['a', 'b'], body: { x: 1 } }]) {
    const { values, errors } = validatePost(input);
    assert.equal(typeof values.title, 'string');
    assert.equal(typeof values.body, 'string');
    assert.ok(errors.title && errors.type && errors.language && errors.category_id);
  }
});

test('validatePost passes through only the five form fields', () => {
  const { values } = validatePost({ ...good, user_id: '1', status: 'published', published_at: '2026-01-01', id: '5', cover_url: 'x' });
  assert.deepEqual(Object.keys(values).sort(), ['body', 'category_id', 'language', 'title', 'type']);
});

// ---- createDraft -----------------------------------------------------------

test('createDraft inserts a draft with the given author and returns the new id', async () => {
  const calls = [];
  const pool = { query: async (sql, params) => { calls.push([sql, params]); return { rows: [{ id: '12' }] }; } };
  assert.equal(await createDraft(pool, '31', good), '12');
  assert.equal(calls.length, 1);
  const [sql, params] = calls[0];
  assert.match(sql, /^INSERT INTO posts/);
  assert.match(sql, /'draft'\) RETURNING id$/);
  assert.doesNotMatch(sql, /published_at|published'/);
  assert.deepEqual(params, ['31', '3', 'My poem', 'line one\nline two', 'poem', 'am']);
  assert.ok(!sql.includes('My poem'), 'values go in parameters, never in the SQL text');
});

test('createDraft: a missing category gives null; any other database error is thrown', async () => {
  const fk = Object.assign(new Error('fk'), { code: '23503', constraint: 'posts_category_id_fkey' });
  assert.equal(await createDraft({ query: async () => { throw fk; } }, '1', good), null);
  const otherFk = Object.assign(new Error('fk'), { code: '23503', constraint: 'posts_user_id_fkey' });
  await assert.rejects(createDraft({ query: async () => { throw otherFk; } }, '1', good), /fk/);
  await assert.rejects(createDraft({ query: async () => { throw new Error('down'); } }, '1', good), /down/);
});
