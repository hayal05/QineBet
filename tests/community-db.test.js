'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createComment, listComments, deleteComment, toggleReaction, postStats, COMMENTS_PER_PAGE } = require('../db/community');

function fakePool(handler) {
  const calls = [];
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return handler(sql, params, calls.length); } };
}

test('createComment only inserts for a published post and returns the id or null', async () => {
  const pool = fakePool(() => ({ rows: [{ id: '5' }] }));
  assert.equal(await createComment(pool, '31', '9', 'Hello'), '5');
  assert.match(pool.calls[0].sql, /status = 'published'/);
  assert.deepEqual(pool.calls[0].params, ['9', '31', 'Hello']);
  assert.equal(await createComment(fakePool(() => ({ rows: [] })), '31', '9', 'Hello'), null);
});

test('listComments gives 20 per page, oldest first, and says whether more exist', async () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({ id: String(i + 1) }));
  const pool = fakePool(() => ({ rows }));
  const r = await listComments(pool, '9', '2');
  assert.equal(r.comments.length, COMMENTS_PER_PAGE);
  assert.equal(r.page, 2);
  assert.equal(r.hasNext, true);
  assert.equal(r.hasPrev, true);
  assert.match(pool.calls[0].sql, /ORDER BY c\.id\b/);
  assert.deepEqual(pool.calls[0].params, ['9', 21, 20]);
  const last = await listComments(fakePool(() => ({ rows: rows.slice(0, 3) })), '9', 'junk');
  assert.equal(last.page, 1);
  assert.equal(last.hasNext, false);
  assert.equal(last.hasPrev, false);
});

test('deleteComment: owner or moderator only (the flag is decided from the role, never from the request)', async () => {
  const member = fakePool(() => ({ rows: [{ post_id: '9' }] }));
  assert.equal(await deleteComment(member, { id: '31', role: 'member' }, '5'), '9');
  assert.deepEqual(member.calls[0].params, ['5', '31', false]);
  assert.match(member.calls[0].sql, /user_id = \$2 OR \$3::boolean/);
  for (const role of ['moderator', 'admin']) {
    const pool = fakePool(() => ({ rows: [{ post_id: '9' }] }));
    await deleteComment(pool, { id: '40', role }, '5');
    assert.deepEqual(pool.calls[0].params, ['5', '40', true]);
  }
  assert.equal(await deleteComment(fakePool(() => ({ rows: [] })), { id: '31', role: 'member' }, '5'), null);
});

test('toggleReaction: like, then unlike, then null for a post that is not published', async () => {
  const like = fakePool(() => ({ rows: [{ post_id: '9' }] }));
  assert.equal(await toggleReaction(like, '31', '9'), true);
  assert.match(like.calls[0].sql, /ON CONFLICT DO NOTHING/);
  assert.match(like.calls[0].sql, /status = 'published'/);
  const unlike = fakePool((sql) => (/^INSERT/.test(sql) ? { rows: [] } : { rows: [{ post_id: '9' }] }));
  assert.equal(await toggleReaction(unlike, '31', '9'), false);
  assert.equal(unlike.calls.length, 2);
  assert.equal(await toggleReaction(fakePool(() => ({ rows: [] })), '31', '9'), null);
});

test('postStats counts with COUNT queries and copes with a signed-out viewer', async () => {
  const pool = fakePool(() => ({ rows: [{ comments: 3, reactions: 7, views: 40, reacted: true }] }));
  assert.deepEqual(await postStats(pool, '9', '31'), { comments: 3, reactions: 7, views: 40, reacted: true });
  assert.match(pool.calls[0].sql, /count\(\*\)/);
  await postStats(pool, '9', null);
  assert.deepEqual(pool.calls[1].params, ['9', null]);
  assert.deepEqual(await postStats(fakePool(() => ({ rows: [] })), '9', null), { comments: 0, reactions: 0, views: 0, reacted: false });
});

test('migrations: comments are limited in length; a person can like a post only once', () => {
  const dir = path.join(__dirname, '../db/migrations');
  const comments = fs.readFileSync(path.join(dir, '007_comments.sql'), 'utf8');
  assert.match(comments, /REFERENCES posts \(id\) ON DELETE CASCADE/);
  assert.match(comments, /BETWEEN 1 AND 2000/);
  const reactions = fs.readFileSync(path.join(dir, '008_reactions.sql'), 'utf8');
  assert.match(reactions, /PRIMARY KEY \(post_id, user_id\)/);
});

test('every query that takes a post id in db/community.js stays on published posts, and deletes check the owner', () => {
  const src = fs.readFileSync(path.join(__dirname, '../db/community.js'), 'utf8');
  assert.equal((src.match(/status = 'published'/g) || []).length, 2); // comment insert and like insert
  assert.match(src, /user_id = \$2 OR \$3::boolean/);
});
