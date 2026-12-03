'use strict';

// T5.10a: the database function that deletes a post. Tested with a fake pool; the route (T5.10c) is
// in tests/delete.test.js.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { deletePost } = require('../db/posts');

function fakePool({ rows = [], error = null } = {}) {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (error) throw error;
      return { rows };
    },
  };
}

test('deletePost: one DELETE limited to the person\'s own post, with the ids as parameters', async () => {
  const pool = fakePool({ rows: [{ id: '5', cover_public_id: null }] });
  assert.deepEqual(await deletePost(pool, '41', '5'), { coverPublicId: null });
  assert.equal(pool.calls.length, 1, 'a single query');
  const { sql, params } = pool.calls[0];
  assert.deepEqual(params, ['5', '41']); // post id, then the signed-in person
  assert.match(sql, /^DELETE FROM posts WHERE id = \$1 AND user_id = \$2/);
  assert.doesNotMatch(sql, /\$3/);
});

test('deletePost: returns the cover image id of the deleted row (T6.5), from the same query', async () => {
  const pool = fakePool({ rows: [{ id: '5', cover_public_id: 'qinebet/covers/abc' }] });
  assert.deepEqual(await deletePost(pool, '41', '5'), { coverPublicId: 'qinebet/covers/abc' });
  assert.equal(pool.calls.length, 1, 'no separate read before the delete');
  assert.match(pool.calls[0].sql, /RETURNING id, cover_public_id$/);
});

test('deletePost: a row without the column in the answer still counts as deleted, with no image', async () => {
  assert.deepEqual(await deletePost(fakePool({ rows: [{ id: '5' }] }), '41', '5'), { coverPublicId: null });
});

test('deletePost: nothing deleted (not theirs, missing, or already gone) is null', async () => {
  assert.equal(await deletePost(fakePool({ rows: [] }), '41', '5'), null);
});

test('deletePost: a database error is thrown, not hidden', async () => {
  await assert.rejects(deletePost(fakePool({ error: new Error('down') }), '41', '5'), /down/);
});
