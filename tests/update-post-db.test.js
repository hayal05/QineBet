'use strict';

// T5.8a: the database functions behind editing a post, tested with a fake pool (no Express needed).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { findOwnPost, updatePost } = require('../db/posts');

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

const values = { title: 'T', body: 'B', type: 'poem', language: 'am', category_id: '3' };

test('findOwnPost: reads by post id and signed-in person only, returns the row', async () => {
  const row = { id: '5', title: 'T', body: 'B', type: 'story', language: 'en', category_id: '3', status: 'draft', published_at: null };
  const pool = fakePool({ rows: [row] });
  assert.deepEqual(await findOwnPost(pool, '41', '5'), row);
  assert.match(pool.calls[0].sql, /WHERE id = \$1 AND user_id = \$2/);
  assert.deepEqual(pool.calls[0].params, ['5', '41']);
});

test('findOwnPost: someone else\'s or missing post is null', async () => {
  assert.equal(await findOwnPost(fakePool({ rows: [] }), '41', '5'), null);
});

test('updatePost: one UPDATE limited to the person\'s own post, never touching status or published_at', async () => {
  const pool = fakePool({ rows: [{ id: '5' }] });
  assert.equal(await updatePost(pool, '41', '5', values), 'updated');
  assert.equal(pool.calls.length, 1);
  const { sql, params } = pool.calls[0];
  assert.deepEqual(params, ['5', '41', 'T', 'B', 'poem', 'am', '3']);
  assert.match(sql, /WHERE id = \$1 AND user_id = \$2/);
  const setPart = sql.split('WHERE')[0];
  assert.match(setPart, /updated_at = now\(\)/);
  assert.doesNotMatch(setPart, /status/);
  assert.doesNotMatch(setPart, /published_at/);
});

test('updatePost: not their post (or no such post) is not_found', async () => {
  assert.equal(await updatePost(fakePool({ rows: [] }), '41', '5', values), 'not_found');
});

test('updatePost: a missing category is bad_category, not a crash', async () => {
  const err = Object.assign(new Error('fk'), { code: '23503', constraint: 'posts_category_id_fkey' });
  assert.equal(await updatePost(fakePool({ error: err }), '41', '5', values), 'bad_category');
});

test('updatePost: any other database error is thrown', async () => {
  await assert.rejects(updatePost(fakePool({ error: new Error('down') }), '41', '5', values), /down/);
  const other = Object.assign(new Error('x'), { code: '23503', constraint: 'other_fkey' });
  await assert.rejects(updatePost(fakePool({ error: other }), '41', '5', values), /x/);
});
