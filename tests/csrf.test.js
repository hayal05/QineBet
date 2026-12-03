'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { csrf, COOKIE_NAME } = require('../lib/csrf');
const { createApp } = require('../app');

const GOOD = 'C'.repeat(43);

// Minimal fake request/response to drive the middleware directly.
function run({ method = 'POST', cookie, body, secure = false }) {
  const req = { method, headers: cookie ? { cookie } : {}, body };
  const out = { cookies: [], status: null, rendered: null, nextCalled: false };
  const res = {
    locals: { t: (k) => k },
    cookie(name, value, opts) { out.cookies.push({ name, value, opts }); },
    status(code) { out.status = code; return this; },
    render(view) { out.rendered = view; },
  };
  csrf({ secure })(req, res, () => { out.nextCalled = true; });
  return { out, res };
}

test('safe methods pass without a token', () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS']) {
    assert.equal(run({ method }).out.nextCalled, true, method);
  }
});

test('POST without a cookie is rejected', () => {
  const { out } = run({ body: { _csrf: GOOD } });
  assert.equal(out.nextCalled, false);
  assert.equal(out.status, 403);
  assert.equal(out.rendered, 'pages/403');
});

test('POST with a cookie but no or wrong form token is rejected', () => {
  for (const body of [undefined, {}, { _csrf: '' }, { _csrf: 'D'.repeat(43) }, { _csrf: GOOD.slice(1) }, { _csrf: [GOOD] }]) {
    const { out } = run({ cookie: `${COOKIE_NAME}=${GOOD}`, body });
    assert.equal(out.nextCalled, false, JSON.stringify(body));
    assert.equal(out.status, 403);
  }
});

test('POST with a malformed cookie is rejected even if the field matches', () => {
  const { out } = run({ cookie: `${COOKIE_NAME}=short`, body: { _csrf: 'short' } });
  assert.equal(out.nextCalled, false);
  assert.equal(out.status, 403);
});

test('POST with matching cookie and token passes', () => {
  const { out } = run({ cookie: `${COOKIE_NAME}=${GOOD}`, body: { _csrf: GOOD } });
  assert.equal(out.nextCalled, true);
  assert.equal(out.status, null);
});

test('csrfToken() creates a cookie once, with safe attributes, and returns the same token', () => {
  const { out, res } = run({ method: 'GET', secure: true });
  assert.equal(out.cookies.length, 0, 'no cookie until a page asks for a token');
  const a = res.locals.csrfToken();
  const b = res.locals.csrfToken();
  assert.equal(a, b);
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(out.cookies.length, 1);
  assert.equal(out.cookies[0].value, a);
  assert.deepEqual(out.cookies[0].opts, { httpOnly: true, sameSite: 'lax', secure: true, path: '/' });
});

test('csrfToken() reuses a valid existing cookie and replaces a malformed one', () => {
  const reuse = run({ method: 'GET', cookie: `${COOKIE_NAME}=${GOOD}` });
  assert.equal(reuse.res.locals.csrfToken(), GOOD);
  assert.equal(reuse.out.cookies.length, 0);

  const replace = run({ method: 'GET', cookie: `${COOKIE_NAME}=junk` });
  const fresh = replace.res.locals.csrfToken();
  assert.notEqual(fresh, 'junk');
  assert.equal(replace.out.cookies.length, 1);
});

test('tokens are different each time', () => {
  const a = run({ method: 'GET' }).res.locals.csrfToken();
  const b = run({ method: 'GET' }).res.locals.csrfToken();
  assert.notEqual(a, b);
});

// Through the real app: the 403 page renders, and a valid token gets past the check.
let server;
let base;
test.before(async () => {
  const app = createApp({ pool: { query: async () => ({ rows: [] }) } });
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => new Promise((resolve) => server.close(resolve)));

async function post(url, { cookie, fields = {} } = {}) {
  return fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
    body: new URLSearchParams(fields),
  });
}

test('app: POST without a token gets the 403 page', async () => {
  const res = await post('/anything');
  const html = await res.text();
  assert.equal(res.status, 403);
  assert.match(html, /Form expired/);
  assert.match(html, /name="robots" content="noindex"/);
});

test('app: POST with a matching token passes the check (then 404, no such route)', async () => {
  const res = await post('/anything', { cookie: `${COOKIE_NAME}=${GOOD}`, fields: { _csrf: GOOD } });
  assert.equal(res.status, 404);
});

test('app: public pages do not set a cookie', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.headers.get('set-cookie'), null);
});

test('the hidden-field partial renders the token', async () => {
  const ejs = require('ejs');
  const html = await ejs.renderFile(require('node:path').join(__dirname, '../views/partials/csrf.ejs'), { csrfToken: () => GOOD });
  assert.match(html, /<input type="hidden" name="_csrf" value="C{43}">/);
});
