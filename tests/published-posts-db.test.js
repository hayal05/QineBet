'use strict';

// T7.1: the query behind the public home page, tested with a fake pool (no Express needed).
// The real SQL was also run on a real PostgreSQL when this was written (see docs/project-status.md).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { listPublishedPosts, parsePage, PAGE_SIZE } = require('../db/posts');

// A fake pool that returns `count` rows (ids count, count-1, ...) and records every call.
function fakePool(count) {
  const calls = [];
  const rows = Array.from({ length: count }, (_, i) => ({
    id: String(count - i), title: `Post ${count - i}`, type: 'poem', language: 'am',
    published_at: new Date('2026-12-01T10:00:00Z'), cover_url: null, author_id: '41', author_name: 'Writer',
    category_id: '1', category_name_en: 'Love', category_name_am: 'ፍቅር',
  }));
  return {
    calls,
    // Like the database: honours the LIMIT parameter.
    query: async (sql, params) => { calls.push({ sql, params }); return { rows: rows.slice(0, params[0]) }; },
  };
}

test('the page size is 12', () => {
  assert.equal(PAGE_SIZE, 12);
});

test('listPublishedPosts: one query, published posts only, newest first, author joined, no body or email', async () => {
  const pool = fakePool(3);
  const result = await listPublishedPosts(pool, 1);
  assert.equal(pool.calls.length, 1);
  const { sql } = pool.calls[0];
  assert.match(sql, /WHERE p\.status = 'published'/);
  assert.match(sql, /ORDER BY p\.published_at DESC, p\.id DESC/); // same order as posts_published_idx
  assert.match(sql, /JOIN users u ON u\.id = p\.user_id/);
  assert.match(sql, /u\.display_name AS author_name/);
  assert.doesNotMatch(sql, /p\.body|\bbody\b/); // cards do not show the text
  assert.doesNotMatch(sql, /email|password_hash|role|bio/); // nothing private from users
  assert.equal(result.posts.length, 3);
  assert.deepEqual(Object.keys(result.posts[0]).sort(), ['author_id', 'author_name', 'category_id', 'category_name_am', 'category_name_en', 'cover_url', 'id', 'language', 'published_at', 'title', 'type']);
});

test('listPublishedPosts: limit and offset are parameters (page size plus one, and the offset), never in the SQL text', async () => {
  const pool = fakePool(0);
  await listPublishedPosts(pool, 1);
  await listPublishedPosts(pool, 2);
  await listPublishedPosts(pool, 5);
  assert.deepEqual(pool.calls.map((c) => c.params), [[13, 0], [13, 12], [13, 48]]);
  for (const { sql } of pool.calls) assert.match(sql, /LIMIT \$1 OFFSET \$2/);
});

test('listPublishedPosts: with more than a page of posts it returns exactly a page and says there is a next page', async () => {
  const result = await listPublishedPosts(fakePool(40), 1);
  assert.equal(result.posts.length, 12);
  assert.equal(result.posts[0].id, '40'); // the newest first
  assert.equal(result.hasNext, true);
  assert.equal(result.hasPrev, false);
  assert.equal(result.page, 1);
});

test('listPublishedPosts: exactly one page of posts has no next page; a short page has none either', async () => {
  const full = await listPublishedPosts(fakePool(12), 1);
  assert.equal(full.posts.length, 12);
  assert.equal(full.hasNext, false);
  const short = await listPublishedPosts(fakePool(5), 1);
  assert.equal(short.posts.length, 5);
  assert.equal(short.hasNext, false);
});

test('listPublishedPosts: a later page has a previous page; an empty database or a page past the end gives no posts', async () => {
  const later = await listPublishedPosts(fakePool(13), 2);
  assert.equal(later.page, 2);
  assert.equal(later.hasPrev, true);
  const none = await listPublishedPosts(fakePool(0), 1);
  assert.deepEqual(none, { posts: [], page: 1, hasPrev: false, hasNext: false });
  const past = await listPublishedPosts({ query: async () => ({ rows: [] }) }, 9);
  assert.deepEqual(past, { posts: [], page: 9, hasPrev: true, hasNext: false });
});

test('listPublishedPosts: a bad page value means page 1 and never reaches the SQL as anything else', async () => {
  const pool = fakePool(0);
  for (const bad of [undefined, null, '', 'abc', '0', '-1', '1.5', '01', ' 2', '2 ', '1e3', '12345', ['1', '2'], { a: 1 }, NaN, "1; DROP TABLE posts"]) {
    pool.calls.length = 0;
    const r = await listPublishedPosts(pool, bad);
    assert.equal(r.page, 1, String(bad));
    assert.deepEqual(pool.calls[0].params, [13, 0], String(bad));
  }
});

test('parsePage: 1 to 4 digits with no leading zero, as text or a number; everything else is 1', () => {
  assert.equal(parsePage('1'), 1);
  assert.equal(parsePage('7'), 7);
  assert.equal(parsePage('9999'), 9999);
  assert.equal(parsePage(3), 3);
  assert.equal(parsePage('10000'), 1);
  assert.equal(parsePage(0), 1);
  assert.equal(parsePage(-4), 1);
  assert.equal(parsePage(2.5), 1);
});

test('listPublishedPosts: a database error is thrown, not hidden', async () => {
  await assert.rejects(listPublishedPosts({ query: async () => { throw new Error('db down'); } }, 1), /db down/);
});

// ---- T7.4: language filter and T7.5: one published post ---------------------

test('listPublishedPosts: a language adds one parameter and one condition; anything else is ignored', async () => {
  let pool = fakePool(0);
  await listPublishedPosts(pool, 2, 'am');
  assert.deepEqual(pool.calls[0].params, [13, 12, 'am']);
  assert.match(pool.calls[0].sql, /p\.status = 'published' AND p\.language = \$3/);
  for (const bad of [undefined, null, '', 'fr', 'EN', "en' OR 1=1", ['en'], 5]) {
    pool = fakePool(0);
    await listPublishedPosts(pool, 1, bad);
    assert.deepEqual(pool.calls[0].params, [13, 0], String(bad));
    assert.doesNotMatch(pool.calls[0].sql, /\$3|AND p\.language/);
  }
});

test('findPublishedPost: published only, by id as a parameter, author and category joined, no private fields', async () => {
  const { findPublishedPost } = require('../db/posts');
  const calls = [];
  const row = { id: '7', title: 'T' };
  const pool = { query: async (sql, params) => { calls.push({ sql, params }); return { rows: [row] }; } };
  assert.equal(await findPublishedPost(pool, '7'), row);
  assert.deepEqual(calls[0].params, ['7']);
  assert.match(calls[0].sql, /p\.id = \$1 AND p\.status = 'published'/);
  assert.match(calls[0].sql, /JOIN users u/);
  assert.match(calls[0].sql, /JOIN categories c/);
  assert.match(calls[0].sql, /p\.body/);
  assert.doesNotMatch(calls[0].sql, /email|password_hash|\brole\b|\bbio\b/);
  assert.equal(await findPublishedPost({ query: async () => ({ rows: [] }) }, '8'), null);
});

// ---- Task 8: category and author lists, categories with counts -------------

test('listPublishedByCategory and listPublishedByAuthor: same query, one extra condition with the id as a parameter', async () => {
  const { listPublishedByCategory, listPublishedByAuthor } = require('../db/posts');
  let pool = fakePool(0);
  await listPublishedByCategory(pool, '4', 3);
  assert.deepEqual(pool.calls[0].params, [13, 24, '4']);
  assert.match(pool.calls[0].sql, /p\.status = 'published' AND p\.category_id = \$3/);
  assert.match(pool.calls[0].sql, /ORDER BY p\.published_at DESC, p\.id DESC/);
  pool = fakePool(0);
  await listPublishedByAuthor(pool, '41', 1);
  assert.deepEqual(pool.calls[0].params, [13, 0, '41']);
  assert.match(pool.calls[0].sql, /p\.status = 'published' AND p\.user_id = \$3/);
  for (const c of pool.calls) assert.doesNotMatch(c.sql, /\bbody\b|email|password_hash/);
});

test('list queries: a next page is reported without a COUNT, and the extra row is dropped', async () => {
  const { listPublishedByCategory } = require('../db/posts');
  const result = await listPublishedByCategory(fakePool(20), '1', 1);
  assert.equal(result.posts.length, 12);
  assert.equal(result.hasNext, true);
  assert.equal(result.hasPrev, false);
});

test('listCategoriesWithCounts: one query, published posts only counted, counts as numbers', async () => {
  const { listCategoriesWithCounts, findCategory } = require('../db/categories');
  const calls = [];
  const pool = { query: async (sql, params) => { calls.push({ sql, params }); return { rows: [{ id: '1', name_en: 'Love', name_am: 'ፍቅር', post_count: '7' }, { id: '2', name_en: 'Family', name_am: 'ቤተሰብ', post_count: '0' }] }; } };
  const rows = await listCategoriesWithCounts(pool);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /LEFT JOIN posts p ON p\.category_id = c\.id AND p\.status = 'published'/);
  assert.match(calls[0].sql, /ORDER BY c\.sort_order, c\.id/);
  assert.deepEqual(rows.map((r) => r.post_count), [7, 0]);
  assert.equal(await findCategory({ query: async () => ({ rows: [] }) }, '9'), null);
});
