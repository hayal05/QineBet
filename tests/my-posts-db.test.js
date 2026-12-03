'use strict';

// T5.7: the database function behind "My posts", tested with a fake pool (no Express needed).
// The page itself is in tests/my-posts.test.js.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { listOwnPosts, MY_POSTS_LIMIT } = require('../db/posts');
const { t } = require('../lib/strings');

function fakePool(rows) {
  const calls = [];
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return { rows }; } };
}

test('listOwnPosts: reads only the person\'s own posts, newest first, with a limit, and returns the rows as they are', async () => {
  const rows = [{ id: '7', title: 'B', type: 'poem', language: 'am', status: 'draft', published_at: null, updated_at: new Date() }];
  const pool = fakePool(rows);
  assert.deepEqual(await listOwnPosts(pool, '41'), rows);
  assert.equal(pool.calls.length, 1);
  const { sql, params } = pool.calls[0];
  assert.deepEqual(params, ['41', MY_POSTS_LIMIT]);
  assert.match(sql, /WHERE user_id = \$1/);
  assert.match(sql, /ORDER BY created_at DESC, id DESC LIMIT \$2/);
  assert.doesNotMatch(sql, /\bbody\b/); // the list never shows the text, so it is not read
});

test('listOwnPosts: no posts gives an empty list; a database error is thrown, not hidden', async () => {
  assert.deepEqual(await listOwnPosts(fakePool([]), '41'), []);
  await assert.rejects(listOwnPosts({ query: async () => { throw new Error('db down'); } }, '41'), /db down/);
});

test('the My posts strings exist (no [missing key] on the page)', () => {
  for (const key of ['myPosts.title', 'myPosts.intro', 'myPosts.empty', 'myPosts.link', 'myPosts.draft', 'myPosts.published', 'myPosts.savedOn', 'myPosts.publish', 'myPosts.list']) {
    assert.ok(!t(key).startsWith('['), key);
  }
});

test('the My posts route is guarded like the rest of /write', () => {
  const src = fs.readFileSync(path.join(__dirname, '../routes/write.js'), 'utf8');
  const line = src.split('\n').find((l) => l.includes("router.get('/write/posts'"));
  assert.ok(line, 'route exists');
  assert.match(line, /requireVerified/);
});
