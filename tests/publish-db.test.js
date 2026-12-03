'use strict';

// T5.6: the database function behind publishing a draft, tested with a fake pool (no Express
// needed). The route is in tests/publish.test.js; the guard rules are in tests/write-routes.test.js.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { publishDraft } = require('../db/posts');
const { t } = require('../lib/strings');

// ---- publishDraft ----------------------------------------------------------

// A fake pool: `update` is the rows the UPDATE returns, `select` the rows of the follow-up SELECT.
function fakePool({ update = [], select = [], error = null } = {}) {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (error) throw error;
      return { rows: /^UPDATE/.test(sql.trim()) ? update : select };
    },
  };
}

test('publishDraft: one UPDATE that only touches the person\'s own draft with text, and sets the date', async () => {
  const pool = fakePool({ update: [{ id: '5' }] });
  assert.equal(await publishDraft(pool, '41', '5'), 'published');
  assert.equal(pool.calls.length, 1, 'no extra query when it worked');
  const { sql, params } = pool.calls[0];
  assert.deepEqual(params, ['5', '41']); // post id, then the signed-in person
  assert.match(sql, /^UPDATE posts SET status = 'published', published_at = now()/);
  assert.match(sql, /WHERE id = \$1 AND user_id = \$2 AND status = 'draft'/);
  assert.match(sql, /btrim\(body, [^)]*\) <> ''/); // a body with only spaces and line breaks does not count
  assert.doesNotMatch(sql, /\$3/); // nothing else comes from outside
});

test('publishDraft: an already published post keeps its date (the UPDATE only matches drafts)', async () => {
  const pool = fakePool({ update: [], select: [{ status: 'published' }] });
  assert.equal(await publishDraft(pool, '41', '5'), 'already');
  assert.match(pool.calls[0].sql, /status = 'draft'/);
});

test('publishDraft: a draft with no text is left alone and reported as empty', async () => {
  const pool = fakePool({ update: [], select: [{ status: 'draft' }] });
  assert.equal(await publishDraft(pool, '41', '5'), 'empty');
});

test('publishDraft: a post that is not theirs or does not exist is not_found, and the SELECT is limited to their own', async () => {
  const pool = fakePool({ update: [], select: [] });
  assert.equal(await publishDraft(pool, '41', '5'), 'not_found');
  assert.equal(pool.calls.length, 2);
  assert.match(pool.calls[1].sql, /WHERE id = \$1 AND user_id = \$2/);
  assert.deepEqual(pool.calls[1].params, ['5', '41']);
});

test('publishDraft: a database error is thrown, not hidden', async () => {
  await assert.rejects(publishDraft(fakePool({ error: new Error('down') }), '41', '5'), /down/);
});

test('the new strings exist', () => {
  for (const key of ['write.publishEmptyTitle', 'write.publishEmptyBody']) {
    assert.notEqual(t(key), key, `${key} is defined`);
  }
});
