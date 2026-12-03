'use strict';

// These tests use a fake pool that records queries. They check the runner's
// logic (ordering, skipping, rollback, locking, filename rules). They do NOT
// prove the SQL runs on a real PostgreSQL: that is verified on first deploy.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runMigrations } = require('../db/migrate');

function makeDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  for (const [name, sql] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), sql);
  return dir;
}

function makeFakePool(alreadyApplied = []) {
  const state = { applied: [...alreadyApplied], log: [], released: null, pending: null };
  const client = {
    async query(sql, params) {
      const s = sql.trim();
      state.log.push(s.split('\n')[0].slice(0, 60));
      if (s.startsWith('SELECT name FROM schema_migrations')) return { rows: state.applied.map((name) => ({ name })) };
      if (s.startsWith('INSERT INTO schema_migrations')) state.pending = params[0];
      if (s === 'COMMIT') { state.applied.push(state.pending); state.pending = null; }
      if (s === 'ROLLBACK') state.pending = null;
      if (s.includes('FAIL_ME')) throw new Error('syntax error');
      return { rows: [] };
    },
    release(destroy) { state.released = destroy === true ? 'destroyed' : 'returned'; },
  };
  return { state, pool: { connect: async () => client } };
}

test('applies pending migrations in order and records them', async () => {
  const dir = makeDir({ '002_b.sql': 'SELECT 2;', '001_a.sql': 'SELECT 1;' });
  const { pool, state } = makeFakePool();
  const ran = await runMigrations(pool, dir);
  assert.deepEqual(ran, ['001_a.sql', '002_b.sql']);
  assert.deepEqual(state.applied, ['001_a.sql', '002_b.sql']);
  assert.equal(state.released, 'returned');
});

test('skips migrations that are already applied', async () => {
  const dir = makeDir({ '001_a.sql': 'SELECT 1;', '002_b.sql': 'SELECT 2;' });
  const { pool } = makeFakePool(['001_a.sql']);
  assert.deepEqual(await runMigrations(pool, dir), ['002_b.sql']);
});

test('does nothing when everything is applied', async () => {
  const dir = makeDir({ '001_a.sql': 'SELECT 1;' });
  const { pool } = makeFakePool(['001_a.sql']);
  assert.deepEqual(await runMigrations(pool, dir), []);
});

test('rolls back, reports the file, stops, and unlocks on failure', async () => {
  const dir = makeDir({ '001_a.sql': 'SELECT 1;', '002_bad.sql': 'FAIL_ME;', '003_c.sql': 'SELECT 3;' });
  const { pool, state } = makeFakePool();
  await assert.rejects(runMigrations(pool, dir), /002_bad\.sql failed/);
  assert.deepEqual(state.applied, ['001_a.sql']);
  assert.ok(state.log.includes('ROLLBACK'));
  assert.ok(state.log.some((l) => l.includes('pg_advisory_unlock')));
  assert.equal(state.released, 'returned');
});

test('takes the advisory lock before doing anything else', async () => {
  const dir = makeDir({ '001_a.sql': 'SELECT 1;' });
  const { pool, state } = makeFakePool();
  await runMigrations(pool, dir);
  assert.ok(state.log[0].includes('pg_advisory_lock'));
});

test('rejects bad filenames and duplicate numbers', async () => {
  const { pool } = makeFakePool();
  await assert.rejects(runMigrations(pool, makeDir({ 'init.sql': 'SELECT 1;' })), /Bad migration filename/);
  await assert.rejects(runMigrations(pool, makeDir({ '001_a.sql': 'x', '001_b.sql': 'y' })), /Duplicate migration number 001/);
});

test('the real migrations folder passes the filename rules', async () => {
  const { pool } = makeFakePool();
  const ran = await runMigrations(pool);
  assert.ok(ran.includes('001_baseline.sql'));
});

test('the real migrations folder has valid, unique, ordered filenames', () => {
  const { listMigrations } = require('../db/migrate');
  const names = listMigrations(path.join(__dirname, '..', 'db', 'migrations')).map((m) => m.name);
  assert.deepEqual(names, [...names].sort());
  assert.ok(names.includes('002_users.sql'));
});
