'use strict';

// Reads 006_posts.sql and checks it against the rest of the code, so the two cannot drift
// apart unnoticed. The database enforces the rules itself; that part is checked by running
// the migration on PostgreSQL.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { t } = require('../lib/strings');
const { MAX_TITLE, MAX_POST_BODY, POST_TYPES, POST_LANGUAGES } = require('../lib/validate');

const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '006_posts.sql'), 'utf8');
const code = sql.replace(/--.*$/gm, '');

function allowed(column) {
  const m = new RegExp(`CHECK \\(${column} IN \\(([^)]*)\\)\\)`).exec(code);
  assert.ok(m, `no CHECK for ${column}`);
  return [...m[1].matchAll(/'([a-z]+)'/g)].map((x) => x[1]);
}

test('post types in the table match the interface strings', () => {
  const types = allowed('type');
  assert.deepEqual(types.sort(), ['essay', 'poem', 'story']);
  for (const type of types) assert.ok(!/^\[/.test(t(`post.type.${type}`)), `missing string post.type.${type}`);
});

test('languages in the table match the language filter strings', () => {
  const langs = allowed('language');
  assert.deepEqual(langs.sort(), ['am', 'en']);
  for (const lang of langs) assert.ok(!/^\[/.test(t(`filter.${lang}`)), `missing string filter.${lang}`);
});

test('statuses are draft and published, and a published post must have a date', () => {
  assert.deepEqual(allowed('status').sort(), ['draft', 'published']);
  assert.match(code, /CHECK \(status = 'draft' OR published_at IS NOT NULL\)/);
});

test('the rules the app relies on are in the table', () => {
  assert.doesNotMatch(code, /slug|_count\b/i);                           // no slugs, no stored counters
  assert.match(code, /category_id\s+bigint\s+NOT NULL REFERENCES categories \(id\) ON DELETE RESTRICT/);
  assert.match(code, /user_id\s+bigint\s+NOT NULL REFERENCES users \(id\) ON DELETE CASCADE/);
  assert.match(code, /\(cover_url IS NULL\) = \(cover_public_id IS NULL\)/);
  assert.match(code, /char_length\(btrim\(title\)\) BETWEEN 1 AND 200/);
});

test('the published-list indexes only cover published posts', () => {
  const indexes = [...code.matchAll(/CREATE INDEX (\w+) ON posts[^;]*;/g)];
  assert.equal(indexes.length, 3);
  assert.equal(indexes.filter((i) => /WHERE status = 'published'/.test(i[0])).length, 2);
});

test('the limits and lists the app uses (lib/validate.js) are the ones in the table', () => {
  assert.deepEqual([...POST_TYPES].sort(), allowed('type').sort());
  assert.deepEqual([...POST_LANGUAGES].sort(), allowed('language').sort());
  assert.match(code, new RegExp(`BETWEEN 1 AND ${MAX_TITLE}\\)`));
  assert.match(code, new RegExp(`char_length\\(body\\) <= ${MAX_POST_BODY}\\)`));
});
