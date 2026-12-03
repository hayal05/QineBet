'use strict';

// T12: checks that guard the security decisions, so a later change cannot quietly undo them.
// These read the source and run without Express; tests/security-http.test.js goes through the real app.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const walk = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

test('no view uses inline styles, inline scripts or event attributes (the policy refuses them)', () => {
  for (const f of walk('views').filter((p) => p.endsWith('.ejs'))) {
    const src = read(f);
    assert.ok(!/\sstyle\s*=/i.test(src), `${f} has an inline style`);
    assert.ok(!/<style[\s>]/i.test(src), `${f} has a style element`);
    assert.ok(!/<script[\s>]/i.test(src), `${f} has a script element`);
    assert.ok(!/\son[a-z]+\s*=/i.test(src), `${f} has an event attribute`);
  }
});

test('views never print raw (unescaped) values other than the checked helpers', () => {
  // Allowed: includes, the body renderer (it escapes first), and a choice between two fixed strings.
  const allowed = /^<%-\s*(include\(|renderBody\()|^<%-\s*[\w.() ]+\s*\?\s*'[^'<%]*'\s*:\s*'[^'<%]*'\s*%>$/;
  for (const f of walk('views').filter((p) => p.endsWith('.ejs'))) {
    for (const m of read(f).matchAll(/<%-[^%]*%>/g)) {
      assert.match(m[0], allowed, `${f}: unescaped output ${m[0]}`);
    }
  }
});

test('the error handler sends nothing about the error to the browser', () => {
  const src = read('app.js');
  const handler = src.slice(src.indexOf('Unhandled error'));
  assert.ok(!/err\.stack/.test(handler));
  assert.ok(!/(send|render|json)\([^)]*err\b[^)]*\)/.test(handler.replace(/console\.error\([^)]*\)/, '')));
});

test('session and CSRF cookies are httpOnly, SameSite and secure in production', () => {
  assert.match(read('lib/session.js'), /httpOnly: true, sameSite: 'lax', secure/);
  assert.match(read('lib/csrf.js'), /httpOnly: true, sameSite: 'lax', secure/);
});

test('every write route has a rate limit: sign-in paths by address, the rest per person', () => {
  const dir = path.join(root, 'routes');
  const open = new Set(['/login', '/register', '/forgot-password', '/reset-password', '/resend-verification', '/logout']);
  const limited = new Set([...read('lib/rate-limit.js').match(/AUTH_PATHS = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
  for (const f of fs.readdirSync(dir)) {
    for (const line of read(`routes/${f}`).split('\n')) {
      const m = /router\.(post|put|patch|delete)\('([^']+)'(.*)/.exec(line);
      if (!m) continue;
      const [, , route, rest] = m;
      if (open.has(route)) {
        assert.ok(route === '/logout' || limited.has(route), `${route} must be in AUTH_PATHS`);
      } else {
        assert.match(rest, /Limit(er)?\b|Limit,/, `${f}: POST ${route} has no per-person rate limit`);
      }
    }
  }
});
