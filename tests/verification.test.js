'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sendVerificationEmail, VERIFY_PATH } = require('../lib/verification');
const { hashToken, isToken } = require('../lib/tokens');

function fakePool() {
  const calls = [];
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return { rows: [], rowCount: 0 }; } };
}
function fakeMailer() {
  const sent = [];
  return { sent, send: async (mail) => { sent.push(mail); return { sent: true, messageId: 'm1' }; } };
}
const user = { id: 7, email: 'meaza@example.com', displayName: 'Meaza G.' };

test('creates a verify_email token and emails a link to it', async () => {
  const pool = fakePool();
  const mailer = fakeMailer();
  const result = await sendVerificationEmail({ pool, mailer, appUrl: 'https://qinebet.example' }, user);
  assert.deepEqual(result, { sent: true, messageId: 'm1' });

  assert.equal(mailer.sent.length, 1);
  const mail = mailer.sent[0];
  assert.equal(mail.to, 'meaza@example.com');
  assert.equal(mail.toName, 'Meaza G.');
  assert.equal(mail.subject, 'Confirm your email address for Qinebet');
  assert.match(mail.text, /^Hello Meaza G\.,/);
  assert.match(mail.text, /expires in 24 hours/);

  const [, token] = new RegExp(`https://qinebet\\.example${VERIFY_PATH}\\?token=([^\\s]+)`).exec(mail.text);
  assert.ok(isToken(token), 'link holds a well-formed token');
  // the database holds only the hash of that token, for this user and purpose
  const insert = pool.calls.find((c) => /^INSERT INTO email_tokens/.test(c.sql));
  assert.equal(insert.params[0], hashToken(token));
  assert.equal(insert.params[1], 7);
  assert.equal(insert.params[2], 'verify_email');
  assert.ok(!JSON.stringify(pool.calls).includes(token), 'raw token is never sent to the database');
});

test('each call makes a new token', async () => {
  const mailer = fakeMailer();
  const ctx = { pool: fakePool(), mailer, appUrl: 'https://qinebet.example' };
  await sendVerificationEmail(ctx, user);
  await sendVerificationEmail(ctx, user);
  const [a, b] = mailer.sent.map((m) => /token=(\S+)/.exec(m.text)[1]);
  assert.notEqual(a, b);
});

test('without APP_URL or a mailer it throws before touching the database', async () => {
  const pool = fakePool();
  await assert.rejects(sendVerificationEmail({ pool, mailer: fakeMailer(), appUrl: null }, user), /APP_URL/);
  await assert.rejects(sendVerificationEmail({ pool, appUrl: 'https://qinebet.example' }, user), /mailer/);
  assert.equal(pool.calls.length, 0);
});

test('a failed send is thrown to the caller', async () => {
  const mailer = { send: async () => { throw new Error('Brevo refused the email (HTTP 401)'); } };
  await assert.rejects(
    sendVerificationEmail({ pool: fakePool(), mailer, appUrl: 'https://qinebet.example' }, user),
    /Brevo refused/
  );
});

// --- resendVerificationEmail (T3.12) ---
const { resendVerificationEmail, RESEND_COOLDOWN_MS } = require('../lib/verification');

function resendPool(recent) {
  const calls = [];
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return { rows: /^SELECT 1/.test(sql) && recent ? [{}] : [] }; } };
}
const resendUser = { id: 7, email: 'meaza@example.com', displayName: 'Meaza G.', verified: false };
const appUrl = 'https://qinebet.example';

test('resend: a verified user gets nothing and the database is not touched', async () => {
  const pool = resendPool(false);
  const mailer = fakeMailer();
  assert.equal(await resendVerificationEmail({ pool, mailer, appUrl }, { ...resendUser, verified: true }), 'already_verified');
  assert.equal(pool.calls.length, 0);
  assert.equal(mailer.sent.length, 0);
});

test('resend: an unused token issued within the last minute means "too_soon" and nothing is sent', async () => {
  const pool = resendPool(true);
  const mailer = fakeMailer();
  const now = Date.UTC(2026, 0, 1, 12, 0, 0);
  assert.equal(await resendVerificationEmail({ pool, mailer, appUrl }, resendUser, now), 'too_soon');
  assert.equal(mailer.sent.length, 0);
  assert.equal(pool.calls.length, 1, 'no new token is created either');
  const { sql, params } = pool.calls[0];
  assert.match(sql, /used_at IS NULL/);
  assert.match(sql, /created_at > \$3/);
  assert.deepEqual(params.slice(0, 2), [7, 'verify_email']);
  assert.equal(params[2].getTime(), now - RESEND_COOLDOWN_MS);
  assert.equal(RESEND_COOLDOWN_MS, 60000);
});

test('resend: otherwise a new link is emailed and "sent" is returned', async () => {
  const pool = resendPool(false);
  const mailer = fakeMailer();
  assert.equal(await resendVerificationEmail({ pool, mailer, appUrl }, resendUser), 'sent');
  assert.equal(mailer.sent.length, 1);
  assert.equal(mailer.sent[0].to, 'meaza@example.com');
  assert.ok(pool.calls.some((c) => /^INSERT INTO email_tokens/.test(c.sql)));
});

test('resend: a failed send is thrown', async () => {
  const mailer = { send: async () => { throw new Error('Could not reach Brevo: timed out'); } };
  await assert.rejects(resendVerificationEmail({ pool: resendPool(false), mailer, appUrl }, resendUser), /Brevo/);
});
