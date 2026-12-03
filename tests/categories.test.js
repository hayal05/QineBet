'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { listCategories } = require('../db/categories');

test('listCategories reads every category in display order and returns the rows as they are', async () => {
  const calls = [];
  const rows = [{ id: '2', name_en: 'Family', name_am: 'ቤተሰብ' }, { id: '1', name_en: 'Love', name_am: 'ፍቅር' }];
  const pool = { query: async (sql, params) => { calls.push([sql, params]); return { rows }; } };
  assert.deepEqual(await listCategories(pool), rows);
  assert.equal(calls.length, 1);
  assert.match(calls[0][0], /FROM categories ORDER BY sort_order, id$/);
  assert.equal(calls[0][1], undefined);                     // nothing from a request goes into the query
});
