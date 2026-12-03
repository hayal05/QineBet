'use strict';

// Checks the seed rows in 005_categories.sql by reading the file, so a typo is
// caught without a database. The database itself enforces the same rules (CHECKs
// and unique indexes); that part is checked by running the migration on PostgreSQL.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '005_categories.sql'), 'utf8');
const rows = [...sql.matchAll(/^\s*\('([^']+)',\s*'([^']+)',\s*(\d+)\)/gm)].map((m) => ({ en: m[1], am: m[2], order: Number(m[3]) }));

test('seed has the categories, with both names and an order', () => {
  assert.ok(rows.length >= 8);
  for (const r of rows) {
    assert.ok(r.en.trim().length >= 1 && [...r.en].length <= 60, r.en);
    assert.ok([...r.am].length >= 1 && [...r.am].length <= 60, r.am);
    assert.match(r.am, /^[\u1200-\u137F ]+$/, `${r.en}: Amharic name must be Ethiopic script only`);
    assert.match(r.en, /^[A-Za-z ]+$/, `${r.am}: English name must be Latin letters only`);
  }
});

test('names are unique (the same rule as the unique indexes) and the order has no repeats', () => {
  assert.equal(new Set(rows.map((r) => r.en.toLowerCase())).size, rows.length);
  assert.equal(new Set(rows.map((r) => r.am)).size, rows.length);
  assert.equal(new Set(rows.map((r) => r.order)).size, rows.length);
});

test('the table keeps the rules the app relies on: no slug column, unique names, id identity', () => {
  assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /slug/i);
  assert.match(sql, /id\s+bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY/);
  assert.match(sql, /CREATE UNIQUE INDEX categories_name_en_lower_key ON categories \(lower\(name_en\)\)/);
});
