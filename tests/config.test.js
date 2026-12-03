'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig, buildPoolConfig } = require('../lib/config');

const URL_OK = 'postgres://user:p%40ss@db.example.com:5432/qinebet';

test('requires DATABASE_URL', () => {
  assert.throws(() => loadConfig({}), /DATABASE_URL/);
});

test('defaults: dev uses no SSL, production verifies', () => {
  assert.equal(loadConfig({ DATABASE_URL: URL_OK }).sslMode, 'off');
  assert.equal(loadConfig({ DATABASE_URL: URL_OK, NODE_ENV: 'production' }).sslMode, 'verify');
});

test('rejects bad SSL mode, port and pool size', () => {
  assert.throws(() => loadConfig({ DATABASE_URL: URL_OK, DATABASE_SSL: 'maybe' }), /DATABASE_SSL/);
  assert.throws(() => loadConfig({ DATABASE_URL: URL_OK, PORT: 'abc' }), /PORT/);
  assert.throws(() => loadConfig({ DATABASE_URL: URL_OK, DB_POOL_MAX: '0' }), /DB_POOL_MAX/);
});

test('pool config maps SSL modes', () => {
  const base = { databaseUrl: URL_OK, poolMax: 5 };
  assert.deepEqual(buildPoolConfig({ ...base, sslMode: 'verify' }).ssl, { rejectUnauthorized: true });
  assert.deepEqual(buildPoolConfig({ ...base, sslMode: 'no-verify' }).ssl, { rejectUnauthorized: false });
  assert.equal(buildPoolConfig({ ...base, sslMode: 'off' }).ssl, false);
  assert.equal(buildPoolConfig({ ...base, sslMode: 'off' }).max, 5);
});

test('sslmode in the URL is stripped, other parts kept', () => {
  const cfg = buildPoolConfig({ databaseUrl: URL_OK + '?sslmode=require&application_name=q', sslMode: 'verify', poolMax: 5 });
  assert.ok(!cfg.connectionString.includes('sslmode'));
  assert.ok(cfg.connectionString.includes('application_name=q'));
  assert.ok(cfg.connectionString.includes('p%40ss'));
});

test('invalid URL error does not leak the secret', () => {
  assert.throws(
    () => buildPoolConfig({ databaseUrl: 'not a url secret123', sslMode: 'off', poolMax: 5 }),
    (err) => !err.message.includes('secret123')
  );
});

test('APP_URL: dev defaults to localhost, production has none unless set', () => {
  assert.equal(loadConfig({ DATABASE_URL: URL_OK, PORT: '4000' }).appUrl, 'http://localhost:4000');
  assert.equal(loadConfig({ DATABASE_URL: URL_OK, NODE_ENV: 'production' }).appUrl, null);
});

test('APP_URL keeps only the origin and rejects bad values', () => {
  const env = { DATABASE_URL: URL_OK, NODE_ENV: 'production' };
  assert.equal(loadConfig({ ...env, APP_URL: 'https://qinebet.onrender.com/' }).appUrl, 'https://qinebet.onrender.com');
  assert.equal(loadConfig({ ...env, APP_URL: 'https://qinebet.onrender.com/x?y=1' }).appUrl, 'https://qinebet.onrender.com');
  assert.throws(() => loadConfig({ ...env, APP_URL: 'qinebet.onrender.com' }), /APP_URL is not a valid URL/);
  assert.throws(() => loadConfig({ ...env, APP_URL: 'ftp://qinebet.example' }), /http:\/\/ or https:\/\//);
  assert.throws(() => loadConfig({ ...env, APP_URL: 'http://qinebet.example' }), /https:\/\/ in production/);
  assert.equal(loadConfig({ DATABASE_URL: URL_OK, APP_URL: 'http://localhost:3000' }).appUrl, 'http://localhost:3000');
});
