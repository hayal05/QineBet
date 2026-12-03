'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { MAX_PASSWORD_LENGTH } = require('../lib/password');

const { verifyPassword, hashPassword } = require('../lib/password');
const { hashToken, newToken, isToken } = require('../lib/tokens');

let server;
let base;
const inserted = [];
const tokenHashes = [];
const sentMail = [];
const liveTokens = new Set(); // verification token hashes that are still unused
let verifyQueries = 0;
const liveResetTokens = new Set(); // reset token hashes that are still unused
const resets = [];                  // successful resets: { hash, newHash }
let loginHash;                 // hash of 'right password' for the login tests (set in before)
const newSessions = [];        // sessions created by logins
const endedSessions = [];      // session hashes deleted
const sessions = new Map();   // session token hash -> user row (for logged-in requests)
const recentlyEmailed = new Set(); // user ids with a verification token younger than a minute

// Fake database: records inserts; emails starting with "taken" violate the unique index.
const pool = {
  query: async (sql, params) => {
    if (/^INSERT INTO users/.test(sql)) {
      if (params[0].startsWith('taken')) {
        throw Object.assign(new Error('duplicate key'), { code: '23505', constraint: 'users_email_lower_key' });
      }
      inserted.push({ email: params[0], passwordHash: params[1], displayName: params[2] });
      return { rows: [{ id: inserted.length }] };
    }
    if (/^SELECT id, password_hash FROM users/.test(sql)) {
      return { rows: params[0] === 'login@example.com' ? [{ id: 601, password_hash: loginHash }] : [] };
    }
    if (/^SELECT id, email, display_name FROM users/.test(sql)) {
      const known = { 'forgot@example.com': 701, 'mailfail-forgot@example.com': 702 };
      return { rows: known[params[0]] ? [{ id: known[params[0]], email: params[0], display_name: 'Forgetful Reader' }] : [] };
    }
    if (/^INSERT INTO sessions/.test(sql)) { newSessions.push({ hash: params[0], userId: params[1] }); return { rows: [] }; }
    if (/^DELETE FROM sessions WHERE token_hash/.test(sql)) { endedSessions.push(params[0]); return { rows: [] }; }
    if (/FROM sessions s/.test(sql)) return { rows: sessions.has(params[0]) ? [sessions.get(params[0])] : [] };
    if (/^SELECT 1 FROM email_tokens/.test(sql)) return { rows: recentlyEmailed.has(params[0]) ? [{ '?column?': 1 }] : [] };
    if (/^WITH used AS[\s\S]*changed AS/.test(sql)) { // reset password: succeeds once per live token
      const [hash, , newHash] = params;
      if (!liveResetTokens.delete(hash)) return { rows: [] };
      resets.push({ hash, newHash });
      return { rows: [{ id: 801 }] };
    }
    if (/^WITH used AS/.test(sql)) { // verify link: succeeds once per live token
      verifyQueries += 1;
      return { rows: liveTokens.delete(params[0]) ? [{ id: 1 }] : [] };
    }
    if (/^INSERT INTO email_tokens/.test(sql)) tokenHashes.push({ hash: params[0], userId: params[1], purpose: params[2] });
    return { rows: [] };
  },
};

// Fake mailer: records emails; addresses starting with "mailfail" make sending fail.
const mailer = {
  send: async (mail) => {
    if (mail.to.startsWith('mailfail')) throw new Error('Brevo refused the email (HTTP 500)');
    sentMail.push(mail);
    return { sent: true, messageId: 'test' };
  },
};

before(async () => {
  loginHash = await hashPassword('right password', { N: 1024, r: 8, p: 1 });
  const app = createApp({ pool, mailer, appUrl: 'https://qinebet.example', authLimit: 1000 });
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

test('GET /register renders the form with the expected fields', async () => {
  const res = await fetch(`${base}/register`);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<form class="form" action="\/register" method="post">/);
  assert.match(html, /name="display_name"[^>]*autocomplete="name"[^>]*required/);
  assert.match(html, /type="email" name="email"[^>]*autocomplete="email"[^>]*required/);
  assert.match(html, /type="password" name="password"[^>]*autocomplete="new-password"[^>]*required/);
  assert.match(html, /<button class="btn btn-primary" type="submit">Create account<\/button>/);
});

test('field length limits match the database and the password helper', async () => {
  const html = await (await fetch(`${base}/register`)).text();
  assert.match(html, /name="display_name"[^>]*maxlength="60"/); // users_display_name_length
  assert.match(html, /name="email"[^>]*maxlength="254"/);        // users_email_length
  assert.match(html, new RegExp(`name="password"[^>]*minlength="8"[^>]*maxlength="${MAX_PASSWORD_LENGTH}"`));
});

test('the form carries a CSRF token that matches the cookie', async () => {
  const res = await fetch(`${base}/register`);
  const html = await res.text();
  const field = /name="_csrf" value="([A-Za-z0-9_-]{43})"/.exec(html);
  assert.ok(field, 'hidden _csrf field present');
  const cookie = res.headers.get('set-cookie');
  assert.ok(cookie.startsWith(`qb_csrf=${field[1]}`));
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
});

test('every label has an input and the page is not cached or indexed', async () => {
  const res = await fetch(`${base}/register`);
  const html = await res.text();
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(html, /name="robots" content="noindex"/);
  assert.equal((html.match(/<label class="field">/g) || []).length, 3);
  assert.equal((html.match(/<input /g) || []).length, 4); // 3 fields + hidden token
  assert.doesNotMatch(html, /\[(nav|filter|post|section|form|footer|site|error|auth|account|email)\.[a-zA-Z.]+\]/);
});

async function submit(fields, { withToken = true } = {}) {
  const page = await fetch(`${base}/register`);
  const html = await page.text();
  const token = /name="_csrf" value="([^"]+)"/.exec(html)[1];
  return fetch(`${base}/register`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_csrf=${token}` },
    body: new URLSearchParams(withToken ? { _csrf: token, ...fields } : fields),
  });
}

const good = { display_name: '  Meaza G.  ', email: '  Meaza@Example.COM ', password: 'correct horse' };

test('POST without a CSRF token is rejected and nothing is stored', async () => {
  const before = inserted.length;
  const res = await submit(good, { withToken: false });
  assert.equal(res.status, 403);
  assert.equal(inserted.length, before);
});

test('valid registration stores a trimmed name, lowercased email and a password hash, then redirects', async () => {
  const before = inserted.length;
  const res = await submit(good);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/register/done');
  assert.equal(inserted.length, before + 1);
  const row = inserted.at(-1);
  assert.equal(row.email, 'meaza@example.com');
  assert.equal(row.displayName, 'Meaza G.');
  assert.match(row.passwordHash, /^scrypt\$/);
  assert.ok(!row.passwordHash.includes('correct horse'));
  assert.equal(await verifyPassword('correct horse', row.passwordHash), true);
});

test('Amharic display names and passwords are accepted', async () => {
  const res = await submit({ display_name: 'ሜአዛ ግርማ', email: 'am@example.com', password: 'የምስጢር ቃል 12345' });
  assert.equal(res.status, 303);
  assert.equal(inserted.at(-1).displayName, 'ሜአዛ ግርማ');
});

test('invalid input re-renders with errors, keeps name and email, never the password, stores nothing', async () => {
  const before = inserted.length;
  const res = await submit({ display_name: '', email: 'not-an-email', password: 'short' });
  const html = await res.text();
  assert.equal(res.status, 400);
  assert.equal(inserted.length, before);
  assert.match(html, /Enter a name of 1 to 60 characters/);
  assert.match(html, /Enter an email address like name@example.com/);
  assert.match(html, /id="pw-err">Use at least 8 characters/);
  assert.match(html, /aria-invalid="true"/);
  assert.doesNotMatch(html, /value="short"/);
});

test('submitted values are kept and HTML in them is escaped', async () => {
  const res = await submit({ display_name: '<b>"x"</b>', email: 'bad', password: 'long enough pw' });
  const html = await res.text();
  assert.equal(res.status, 400);
  assert.match(html, /value="&lt;b&gt;&#34;x&#34;&lt;\/b&gt;"/);
  assert.doesNotMatch(html, /<b>"x"/);
  assert.doesNotMatch(html, /long enough pw/);
});

test('a duplicate email is rejected with a clear message and keeps the typed values', async () => {
  const before = inserted.length;
  const res = await submit({ display_name: 'Dup', email: 'Taken@Example.com', password: 'correct horse' });
  const html = await res.text();
  assert.equal(res.status, 409);
  assert.equal(inserted.length, before);
  assert.match(html, /An account with this email already exists/);
  assert.match(html, /value="taken@example.com"/);
});

test('GET /register/done shows the confirmation page', async () => {
  const res = await fetch(`${base}/register/done`);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /Account created/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('valid registration emails one verification link to the new address', async () => {
  const before = sentMail.length;
  const res = await submit({ display_name: 'Link Test', email: 'Link@Example.com', password: 'correct horse' });
  assert.equal(res.status, 303);
  assert.equal(sentMail.length, before + 1);
  const mail = sentMail.at(-1);
  assert.equal(mail.to, 'link@example.com');
  assert.equal(mail.toName, 'Link Test');
  const token = /^https:\/\/qinebet\.example\/verify-email\?token=([A-Za-z0-9_-]{43})$/m.exec(mail.text)[1];
  const stored = tokenHashes.at(-1);
  assert.equal(stored.hash, hashToken(token));
  assert.equal(stored.userId, inserted.length); // the id the fake database gave the new user
  assert.equal(stored.purpose, 'verify_email');
});

test('if the email cannot be sent, signup still succeeds and only the reason is logged', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const before = inserted.length;
  const res = await submit({ display_name: 'No Mail', email: 'mailfail@example.com', password: 'correct horse' });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/register/done');
  assert.equal(inserted.length, before + 1);
  assert.equal(logged.mock.calls.length, 1);
  const line = logged.mock.calls[0].arguments.join(' ');
  assert.match(line, /Verification email not sent: Brevo refused the email/);
  assert.doesNotMatch(line, /verify-email|token=/);
});

test('invalid or duplicate registrations send no email', async () => {
  const before = sentMail.length;
  await submit({ display_name: '', email: 'bad', password: 'x' });
  await submit({ display_name: 'Dup', email: 'taken@example.com', password: 'correct horse' });
  assert.equal(sentMail.length, before);
});

test('GET /verify-email with a valid token confirms the email, once', async () => {
  const token = newToken();
  liveTokens.add(hashToken(token));
  const first = await fetch(`${base}/verify-email?token=${token}`);
  const html = await first.text();
  assert.equal(first.status, 200);
  assert.match(html, /Email confirmed/);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  assert.match(html, /name="robots" content="noindex"/);

  const second = await fetch(`${base}/verify-email?token=${token}`);
  assert.equal(second.status, 400);
  assert.match(await second.text(), /Link not valid/);
});

test('GET /verify-email rejects unknown, malformed, missing and repeated tokens', async () => {
  const before = verifyQueries;
  const unknown = await fetch(`${base}/verify-email?token=${newToken()}`);
  assert.equal(unknown.status, 400);
  assert.equal(verifyQueries, before + 1, 'a well-formed unknown token is looked up');

  const t = newToken();
  for (const query of ['', '?token=', '?token=abc', `?token=${t}&token=${t}`, `?token[]=${t}`]) {
    const res = await fetch(`${base}/verify-email${query}`);
    assert.equal(res.status, 400, query);
    assert.match(await res.text(), /invalid, has expired, or was already used/, query);
  }
  assert.equal(verifyQueries, before + 1, 'malformed tokens never reach the database');
});

// --- resend verification (T3.12) ---
function loginAs(user) {
  const sid = newToken();
  sessions.set(hashToken(sid), user);
  return sid;
}

async function postResend({ sid, csrf = true } = {}) {
  const page = await fetch(`${base}/register`); // any page with a form gives a CSRF token
  const token = /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
  return fetch(`${base}/resend-verification`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_csrf=${token}${sid ? `; qb_sid=${sid}` : ''}` },
    body: new URLSearchParams(csrf ? { _csrf: token } : {}),
  });
}
const member = (over) => ({ id: 501, email: 'resend@example.com', display_name: 'Re Send', role: 'member', email_verified_at: null, ...over });

test('resend: without a login it redirects to /login and sends nothing', async () => {
  const before = sentMail.length;
  const res = await postResend();
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/login');
  assert.equal(sentMail.length, before);
});

test('resend: needs the CSRF token', async () => {
  const before = sentMail.length;
  const res = await postResend({ sid: loginAs(member()), csrf: false });
  assert.equal(res.status, 403);
  assert.equal(sentMail.length, before);
});

test('resend: a logged-in unverified user gets a new link at their own address', async () => {
  const before = sentMail.length;
  const res = await postResend({ sid: loginAs(member()) });
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /Check your email/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(sentMail.length, before + 1);
  const mail = sentMail.at(-1);
  assert.equal(mail.to, 'resend@example.com');
  assert.equal(mail.toName, 'Re Send');
  const token = /token=([A-Za-z0-9_-]{43})$/m.exec(mail.text)[1];
  const stored = tokenHashes.at(-1);
  assert.equal(stored.hash, hashToken(token));
  assert.equal(stored.userId, 501);
});

test('resend: within a minute of the last link it says to wait (429) and sends nothing', async () => {
  recentlyEmailed.add(502);
  const before = sentMail.length;
  const res = await postResend({ sid: loginAs(member({ id: 502 })) });
  assert.equal(res.status, 429);
  assert.match(await res.text(), /Please wait a moment/);
  assert.equal(sentMail.length, before);
});

test('resend: an already verified user is told so and gets no email', async () => {
  const before = sentMail.length;
  const res = await postResend({ sid: loginAs(member({ id: 503, email_verified_at: new Date() })) });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Already confirmed/);
  assert.equal(sentMail.length, before);
});

test('resend: if the email cannot be sent the person is told (503) and only the reason is logged', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const res = await postResend({ sid: loginAs(member({ id: 504, email: 'mailfail@example.com' })) });
  assert.equal(res.status, 503);
  assert.match(await res.text(), /Email not sent/);
  assert.match(logged.mock.calls[0].arguments.join(' '), /Verification email not sent: Brevo refused/);
});

// --- login (T3.13) ---
async function postLogin(fields, { sid } = {}) {
  const page = await fetch(`${base}/login`);
  const token = /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
  return fetch(`${base}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_csrf=${token}${sid ? `; qb_sid=${sid}` : ''}` },
    body: new URLSearchParams({ _csrf: token, ...fields }),
  });
}
const sessionCookie = (res) => res.headers.getSetCookie().find((c) => c.startsWith('qb_sid='));

test('GET /login renders the form, uncached and not indexed', async () => {
  const res = await fetch(`${base}/login`);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(html, /name="robots" content="noindex"/);
  assert.match(html, /<form class="form" action="\/login" method="post">/);
  assert.match(html, /type="email" name="email"[^>]*autocomplete="email"[^>]*required/);
  assert.match(html, /type="password" name="password"[^>]*autocomplete="current-password"[^>]*required/);
  assert.match(html, /<button class="btn btn-primary" type="submit">Sign in<\/button>/);
  assert.match(html, /name="_csrf" value="[A-Za-z0-9_-]{43}"/);
  assert.doesNotMatch(html, /\[(nav|filter|post|section|form|footer|site|error|auth|account|email)\.[a-zA-Z.]+\]/);
});

test('login with the right password starts a session and sets a safe cookie', async () => {
  const before = newSessions.length;
  const res = await postLogin({ email: '  Login@Example.com ', password: 'right password' });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/');
  const cookie = sessionCookie(res);
  assert.ok(cookie, 'session cookie set');
  const raw = /^qb_sid=([^;]+)/.exec(cookie)[1];
  assert.ok(isToken(raw));
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Expires=/);
  assert.equal(newSessions.length, before + 1);
  assert.equal(newSessions.at(-1).hash, hashToken(raw)); // only the hash is stored
  assert.equal(newSessions.at(-1).userId, 601);
});

test('a wrong password and an unknown email give the same 401 message and no session', async () => {
  const before = newSessions.length;
  const wrong = await postLogin({ email: 'login@example.com', password: 'wrong password' });
  const unknown = await postLogin({ email: 'nobody@example.com', password: 'right password' });
  const wrongHtml = await wrong.text();
  const unknownHtml = await unknown.text();
  for (const [res, html] of [[wrong, wrongHtml], [unknown, unknownHtml]]) {
    assert.equal(res.status, 401);
    assert.match(html, /Email or password is incorrect/);
    assert.equal(sessionCookie(res), undefined);
    assert.doesNotMatch(html, /wrong password|right password/);
  }
  assert.match(wrongHtml, /value="login@example.com"/);   // the typed email is kept
  assert.equal(newSessions.length, before);
});

test('odd input is a failed login, not a crash (missing, repeated or empty fields)', async () => {
  const before = newSessions.length;
  const page = await fetch(`${base}/login`);
  const token = /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
  const send = (body) => fetch(`${base}/login`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_csrf=${token}` }, body,
  });
  for (const body of [`_csrf=${token}`, `_csrf=${token}&email=&password=`, `_csrf=${token}&email=a%40b.co&email=c%40d.co&password=x`, `_csrf=${token}&email=${'a'.repeat(300)}%40b.co&password=x`]) {
    assert.equal((await send(body)).status, 401, body.slice(0, 60));
  }
  assert.equal(newSessions.length, before);
});

test('login without the CSRF token is rejected', async () => {
  const before = newSessions.length;
  const res = await fetch(`${base}/login`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: 'login@example.com', password: 'right password' }),
  });
  assert.equal(res.status, 403);
  assert.equal(newSessions.length, before);
});

test('an unverified person can sign in (the fake user has no verified date)', async () => {
  const res = await postLogin({ email: 'login@example.com', password: 'right password' });
  assert.equal(res.status, 303);
});

test('logging in again ends the session already on that browser', async () => {
  const oldSid = loginAs(member({ id: 601, email: 'login@example.com' }));
  const res = await postLogin({ email: 'login@example.com', password: 'right password' }, { sid: oldSid });
  assert.equal(res.status, 303);
  assert.ok(endedSessions.includes(hashToken(oldSid)));
  assert.notEqual(/^qb_sid=([^;]+)/.exec(sessionCookie(res))[1], oldSid);
});

test('GET /login while signed in goes to the home page', async () => {
  const res = await fetch(`${base}/login`, { redirect: 'manual', headers: { cookie: `qb_sid=${loginAs(member())}` } });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/');
});

// --- logout (T3.14) ---
async function postLogout({ sid, csrf = true } = {}) {
  const page = await fetch(`${base}/login`); // any page with a form gives a CSRF token
  const token = /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
  return fetch(`${base}/logout`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_csrf=${token}${sid ? `; qb_sid=${sid}` : ''}` },
    body: new URLSearchParams(csrf ? { _csrf: token } : {}),
  });
}

test('logout ends the session, clears the cookie and goes home', async () => {
  const sid = loginAs(member());
  const res = await postLogout({ sid });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/');
  assert.ok(endedSessions.includes(hashToken(sid)), 'session row deleted');
  const cookie = sessionCookie(res);
  assert.match(cookie, /^qb_sid=;/);                 // emptied
  assert.match(cookie, /Expires=Thu, 01 Jan 1970/);  // and expired
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
});

test('logout needs the CSRF token and does nothing without it', async () => {
  const sid = loginAs(member());
  const before = endedSessions.length;
  const res = await postLogout({ sid, csrf: false });
  assert.equal(res.status, 403);
  assert.equal(endedSessions.length, before);
  assert.equal(sessionCookie(res), undefined);
});

test('logout is harmless when not signed in, and also clears a stale cookie', async () => {
  const before = endedSessions.length;
  const none = await postLogout();
  assert.equal(none.status, 303);
  const stale = await postLogout({ sid: newToken() }); // well-formed cookie, no such session
  assert.equal(stale.status, 303);
  assert.match(sessionCookie(stale), /^qb_sid=;/);
  assert.equal(endedSessions.length, before, 'nothing to delete in either case');
});

test('GET /logout does not sign anyone out', async () => {
  const sid = loginAs(member());
  const before = endedSessions.length;
  const res = await fetch(`${base}/logout`, { redirect: 'manual', headers: { cookie: `qb_sid=${sid}` } });
  assert.equal(res.status, 404);
  assert.equal(endedSessions.length, before);
});

// --- nav login state and /account (T3.15) ---
const navLinks = (html) => [...html.matchAll(/<nav class="(top-nav|tabbar)"[\s\S]*?<\/nav>/g)].map((m) => m[0]);
const asBrowser = (sid) => ({ redirect: 'manual', headers: sid ? { cookie: `qb_sid=${sid}` } : {} });

test('signed out: both navs offer "Sign in" (not Account) and mark /login as current on its own page', async () => {
  const html = await (await fetch(`${base}/register`)).text();
  const navs = navLinks(html);
  assert.equal(navs.length, 2, 'top nav and bottom tab bar');
  for (const nav of navs) {
    assert.match(nav, /<a href="\/login"[^>]*aria-current="page"/); // /register counts as the sign-in area
    assert.match(nav, /Sign in/);
    assert.doesNotMatch(nav, /href="\/account"|Account/);
  }
});

test('signed in: both navs offer "Account" (not Sign in)', async () => {
  const html = await (await fetch(`${base}/register`, asBrowser(loginAs(member())))).text();
  for (const nav of navLinks(html)) {
    assert.match(nav, /href="\/account"/);
    assert.match(nav, /Account/);
    assert.doesNotMatch(nav, /href="\/login"|Sign in/);
  }
});

test('GET /account without a login goes to /login', async () => {
  const res = await fetch(`${base}/account`, asBrowser());
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/login');
});

test('GET /account for an unverified person shows their details, the resend form and the sign out form', async () => {
  const res = await fetch(`${base}/account`, asBrowser(loginAs(member({ display_name: '<b>Re</b> ሜአዛ', email: 'resend@example.com' }))));
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(html, /name="robots" content="noindex"/);
  assert.match(html, /<h1 id="account-h">Your account<\/h1>/);
  assert.match(html, /<span class="avatar avatar-sm" aria-hidden="true">B<\/span>/, 'small avatar: first letter of the name, markup not interpreted');
  assert.match(html, /&lt;b&gt;Re&lt;\/b&gt; ሜአዛ/);          // escaped, Amharic intact
  assert.doesNotMatch(html, /<b>Re<\/b>/);
  assert.match(html, /resend@example\.com/);
  assert.match(html, /<a href="\/users\/\d+">View your public profile<\/a>/);
  assert.match(html, /Not confirmed yet/);
  assert.match(html, /<form class="form" action="\/resend-verification" method="post">/);
  assert.match(html, /<form action="\/logout" method="post">/);
  assert.equal((html.match(/name="_csrf"/g) || []).length, 2, 'each form has a token');
  assert.match(html, /<a href="\/account"[^>]*aria-current="page"/);
  assert.doesNotMatch(html, /\[(nav|filter|post|section|form|footer|site|error|auth|account|email)\.[a-zA-Z.]+\]/);
});

test('GET /account for a verified person has no resend form but still has sign out', async () => {
  const html = await (await fetch(`${base}/account`, asBrowser(loginAs(member({ email_verified_at: new Date() }))))).text();
  assert.match(html, /<dd>Confirmed<\/dd>/);
  assert.doesNotMatch(html, /resend-verification/);
  assert.match(html, /action="\/logout"/);
});

test('the account page forms work end to end: resend button posts with its own token', async () => {
  const sid = loginAs(member({ id: 701, email: 'btn@example.com' }));
  const page = await fetch(`${base}/account`, asBrowser(sid));
  const csrfCookie = /qb_csrf=([^;]+)/.exec(page.headers.get('set-cookie'))[1];
  const token = /action="\/resend-verification"[\s\S]*?name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
  assert.equal(token, csrfCookie);
  const before = sentMail.length;
  const res = await fetch(`${base}/resend-verification`, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_csrf=${token}; qb_sid=${sid}` },
    body: new URLSearchParams({ _csrf: token }),
  });
  assert.equal(res.status, 200);
  assert.equal(sentMail.length, before + 1);
});

// ---- T4.1: forgot-password -------------------------------------------------

async function postForgot(fields, { withToken = true } = {}) {
  const page = await fetch(`${base}/forgot-password`);
  const token = /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
  return fetch(`${base}/forgot-password`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_csrf=${token}` },
    body: new URLSearchParams(withToken ? { _csrf: token, ...fields } : fields),
  });
}

test('GET /forgot-password renders the form, not cached, with a CSRF token', async () => {
  const res = await fetch(`${base}/forgot-password`);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(html, /<form class="form" action="\/forgot-password" method="post">/);
  assert.match(html, /type="email" name="email"[^>]*autocomplete="email"[^>]*required/);
  assert.match(html, /name="_csrf"/);
  assert.match(html, /name="robots" content="noindex"/);
  assert.doesNotMatch(html, /\[(nav|filter|post|section|form|footer|site|error|auth|account|email)\.[a-zA-Z.]+\]/);
});

test('the login page links to forgot-password', async () => {
  assert.match(await (await fetch(`${base}/login`)).text(), /href="\/forgot-password"/);
});

test('an existing account gets a reset email with a one-hour link and a stored hashed token', async () => {
  const mailBefore = sentMail.length;
  const tokensBefore = tokenHashes.length;
  const res = await postForgot({ email: '  Forgot@Example.com ' });
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /Check your email/);
  assert.equal(sentMail.length, mailBefore + 1);
  const mail = sentMail.at(-1);
  assert.equal(mail.to, 'forgot@example.com');
  assert.equal(mail.subject, 'Reset your Qinebet password');
  assert.match(mail.text, /expires in 1 hour/);
  const [, token] = /https:\/\/qinebet\.example\/reset-password\?token=(\S+)/.exec(mail.text);
  assert.ok(isToken(token));
  assert.equal(tokenHashes.length, tokensBefore + 1);
  assert.deepEqual(tokenHashes.at(-1), { hash: hashToken(token), userId: 701, purpose: 'reset_password' });
});

test('an unknown address gets the same page and no email or token', async () => {
  const known = await (await postForgot({ email: 'forgot@example.com' })).text();
  const mailBefore = sentMail.length;
  const tokensBefore = tokenHashes.length;
  const res = await postForgot({ email: 'nobody@example.com' });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), known.replace(/name="_csrf"[^>]*>/g, ''), 'identical page');
  assert.equal(sentMail.length, mailBefore);
  assert.equal(tokenHashes.length, tokensBefore);
});

test('a failed send still shows the same page (the reason is only logged)', async () => {
  const original = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.join(' '));
  try {
    const res = await postForgot({ email: 'mailfail-forgot@example.com' });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Check your email/);
  } finally { console.error = original; }
  assert.ok(logged.some((l) => /Password reset email not sent: Brevo refused/.test(l)));
});

test('an invalid address is rejected with an error and sends nothing', async () => {
  const mailBefore = sentMail.length;
  const res = await postForgot({ email: 'not-an-email' });
  const html = await res.text();
  assert.equal(res.status, 400);
  assert.match(html, /Enter an email address like name@example\.com\./);
  assert.match(html, /value="not-an-email"/);
  assert.equal(sentMail.length, mailBefore);
});

test('a missing or non-text email is rejected', async () => {
  assert.equal((await postForgot({})).status, 400);
  assert.equal((await postForgot({ email: 'a'.repeat(250) + '@example.com' })).status, 400);
});

test('forgot-password POST without a CSRF token is rejected and sends nothing', async () => {
  const mailBefore = sentMail.length;
  const res = await postForgot({ email: 'forgot@example.com' }, { withToken: false });
  assert.equal(res.status, 403);
  assert.equal(sentMail.length, mailBefore);
});

// ---- T4.2: reset password --------------------------------------------------

function resetToken() {
  const token = newToken();
  liveResetTokens.add(hashToken(token));
  return token;
}
async function postReset(fields, { withToken = true } = {}) {
  const page = await fetch(`${base}/reset-password?token=${fields.token && isToken(fields.token) ? fields.token : newToken()}`);
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await page.text())[1];
  return fetch(`${base}/reset-password`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `qb_csrf=${csrf}` },
    body: new URLSearchParams(withToken ? { _csrf: csrf, ...fields } : fields),
  });
}

test('GET /reset-password with a well-formed token shows the form with the token and no caching', async () => {
  const token = resetToken();
  const res = await fetch(`${base}/reset-password?token=${token}`);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer', 'the token in the address is not sent to other sites');
  assert.match(html, /<form class="form" action="\/reset-password" method="post">/);
  assert.ok(html.includes(`name="token" value="${token}"`));
  assert.match(html, /type="password" name="password"[^>]*autocomplete="new-password"[^>]*required/);
  assert.match(html, /name="robots" content="noindex"/);
  assert.doesNotMatch(html, /\[(nav|filter|post|section|form|footer|site|error|auth|account|email)\.[a-zA-Z.]+\]/);
});

test('GET /reset-password with a missing or malformed token says the link is not valid', async () => {
  for (const q of ['', '?token=abc', `?token=${'x'.repeat(44)}`, '?token[]=a']) {
    const res = await fetch(`${base}/reset-password${q}`);
    assert.equal(res.status, 400, q);
    assert.match(await res.text(), /Link not valid/);
  }
});

test('a valid token and password set the new password (hashed), once', async () => {
  const token = resetToken();
  const before = resets.length;
  const res = await postReset({ token, password: 'brand new pass' });
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /Password changed/);
  assert.match(html, /href="\/login"/);
  assert.equal(resets.length, before + 1);
  assert.equal(resets.at(-1).hash, hashToken(token));
  assert.notEqual(resets.at(-1).newHash, 'brand new pass');
  assert.equal(await verifyPassword('brand new pass', resets.at(-1).newHash), true);
  // the same token again is refused and changes nothing
  const again = await postReset({ token, password: 'another pass1' });
  assert.equal(again.status, 400);
  assert.match(await again.text(), /Link not valid/);
  assert.equal(resets.length, before + 1);
});

test('a successful reset clears this browser\'s session cookie', async () => {
  const res = await postReset({ token: resetToken(), password: 'brand new pass' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie') || '', /qb_sid=;/);
});

test('a too short or too long password re-shows the form with an error and keeps the token usable', async () => {
  const token = resetToken();
  const before = resets.length;
  const short = await postReset({ token, password: 'short' });
  const html = await short.text();
  assert.equal(short.status, 400);
  assert.match(html, /Use at least 8 characters\./);
  assert.ok(html.includes(`name="token" value="${token}"`));
  const long = await postReset({ token, password: 'x'.repeat(MAX_PASSWORD_LENGTH + 1) });
  assert.equal(long.status, 400);
  assert.match(await long.text(), /no more than 128/);
  assert.equal(resets.length, before);
  assert.ok(liveResetTokens.has(hashToken(token)), 'token not used up by a mistake');
  assert.equal((await postReset({ token, password: 'good password' })).status, 200);
});

test('an unknown, expired or malformed token changes nothing', async () => {
  const before = resets.length;
  const unknown = await postReset({ token: newToken(), password: 'good password' });
  assert.equal(unknown.status, 400);
  assert.match(await unknown.text(), /Link not valid/);
  const bad = await postReset({ token: 'nope', password: 'good password' });
  assert.equal(bad.status, 400);
  const missing = await postReset({ password: 'good password' });
  assert.equal(missing.status, 400);
  assert.equal(resets.length, before);
});

test('reset POST without a CSRF token is rejected', async () => {
  const token = resetToken();
  const before = resets.length;
  const res = await postReset({ token, password: 'good password' }, { withToken: false });
  assert.equal(res.status, 403);
  assert.equal(resets.length, before);
  assert.ok(liveResetTokens.has(hashToken(token)));
});
