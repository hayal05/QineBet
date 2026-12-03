'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isBot, viewerKey, countsAsView } = require('../lib/views');
const { recordView } = require('../db/views');

const CHROME = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36';
const req = (over = {}) => ({ method: 'GET', ip: '203.0.113.7', headers: { 'user-agent': CHROME }, user: null, ...over });

test('bots, preview fetchers, tools and empty browser names are not counted', () => {
  for (const ua of ['Googlebot/2.1', 'facebookexternalhit/1.1', 'WhatsApp/2.23', 'TelegramBot (like TwitterBot)', 'curl/8.4.0',
    'python-requests/2.31', 'UptimeRobot/2.0', 'HeadlessChrome/120', 'Slackbot-LinkExpanding 1.0', '', '   ', undefined, null]) {
    assert.equal(isBot(ua), true, String(ua));
  }
  assert.equal(isBot(CHROME), false);
  assert.equal(isBot('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605.1.15 Safari/604.1'), false);
});

test('the viewer key is stable, keyed and never contains the address', () => {
  const a = viewerKey(req(), 'salt-1');
  assert.equal(a, viewerKey(req(), 'salt-1'));
  assert.notEqual(a, viewerKey(req(), 'salt-2'));
  assert.notEqual(a, viewerKey(req({ ip: '203.0.113.8' }), 'salt-1'));
  assert.notEqual(a, viewerKey(req({ headers: { 'user-agent': 'Other/1.0' } }), 'salt-1'));
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.ok(!a.includes('203'));
});

test('countsAsView: people count; HEAD, bots, prefetch and the author do not', () => {
  const post = { author_id: '31' };
  assert.equal(countsAsView(req(), post), true);
  assert.equal(countsAsView(req({ user: { id: '40' } }), post), true);
  assert.equal(countsAsView(req({ method: 'HEAD' }), post), false);
  assert.equal(countsAsView(req({ headers: { 'user-agent': 'Googlebot/2.1' } }), post), false);
  assert.equal(countsAsView(req({ headers: { 'user-agent': CHROME, purpose: 'prefetch' } }), post), false);
  assert.equal(countsAsView(req({ headers: { 'user-agent': CHROME, 'sec-purpose': 'prefetch;prerender' } }), post), false);
  assert.equal(countsAsView(req({ user: { id: 31 } }), post), false); // the author, whatever the id's type
});

test('recordView inserts once per reader per day and says whether it was new', async () => {
  const calls = [];
  const fresh = { query: async (sql, params) => { calls.push({ sql, params }); return { rows: [{ post_id: '9' }] }; } };
  assert.equal(await recordView(fresh, '9', 'abc'), true);
  assert.match(calls[0].sql, /ON CONFLICT DO NOTHING/);
  assert.deepEqual(calls[0].params, ['9', 'abc']);
  assert.equal(await recordView({ query: async () => ({ rows: [] }) }, '9', 'abc'), false);
});

test('migration: one row per post, reader and day; deleted with the post; no address stored', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../db/migrations/009_post_views.sql'), 'utf8');
  assert.match(sql, /PRIMARY KEY \(post_id, viewer_key, viewed_on\)/);
  assert.match(sql, /REFERENCES posts \(id\) ON DELETE CASCADE/);
  assert.ok(!/\bip\b/i.test(sql.replace(/--.*$/gm, '')));
});

test('the article page counts a view only through countsAsView and never lets a failure break the page', () => {
  const src = fs.readFileSync(path.join(__dirname, '../routes/pages.js'), 'utf8');
  assert.match(src, /if \(countsAsView\(req, post\)\)/);
  assert.match(src, /recordView\([^)]*\)[^;]*\.catch\(/s);
});
