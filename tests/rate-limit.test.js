'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { AUTH_PATHS } = require('../lib/rate-limit');

const pool = { query: async () => ({ rows: [] }) };

async function withApp(options, fn) {
  const app = createApp({ pool, ...options });
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { await new Promise((resolve) => server.close(resolve)); }
}

const post = (base, url, ip) => fetch(`${base}${url}`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', ...(ip ? { 'x-forwarded-for': ip } : {}) },
  body: '',
});

test('the auth path list covers the planned account routes', () => {
  for (const p of ['/register', '/login', '/forgot-password', '/reset-password', '/resend-verification']) {
    assert.ok(AUTH_PATHS.includes(p), p);
  }
});

test('POSTs to auth paths are blocked with a 429 page once the limit is used', async () => {
  await withApp({ authLimit: 3 }, async (base) => {
    // No token is sent, so allowed requests end at the CSRF 403; what matters is the switch to 429.
    for (let i = 0; i < 3; i++) assert.equal((await post(base, '/login')).status, 403, `request ${i + 1}`);
    const blocked = await post(base, '/login');
    assert.equal(blocked.status, 429);
    assert.match(await blocked.text(), /Too many attempts/);
    assert.ok(blocked.headers.get('retry-after'), 'Retry-After header present');
    assert.ok(blocked.headers.get('ratelimit') || blocked.headers.get('ratelimit-policy'), 'standard rate limit headers present');
  });
});

test('all auth paths share one count per IP', async () => {
  await withApp({ authLimit: 2 }, async (base) => {
    assert.equal((await post(base, '/login')).status, 403);
    assert.equal((await post(base, '/register')).status, 403);
    assert.equal((await post(base, '/forgot-password')).status, 429);
  });
});

test('GET requests and other paths are not counted', async () => {
  await withApp({ authLimit: 1 }, async (base) => {
    for (let i = 0; i < 5; i++) {
      assert.equal((await fetch(`${base}/login`)).status, 200); // a GET is never counted
      assert.equal((await post(base, '/somewhere-else')).status, 403);
    }
  });
});

test('different client IPs are counted separately', async () => {
  await withApp({ authLimit: 1 }, async (base) => {
    assert.equal((await post(base, '/login', '203.0.113.1')).status, 403);
    assert.equal((await post(base, '/login', '203.0.113.1')).status, 429);
    assert.equal((await post(base, '/login', '203.0.113.2')).status, 403);
  });
});

test('default limit is 20 submissions per window', async () => {
  await withApp({}, async (base) => {
    for (let i = 0; i < 20; i++) assert.equal((await post(base, '/login')).status, 403);
    assert.equal((await post(base, '/login')).status, 429);
  });
});
