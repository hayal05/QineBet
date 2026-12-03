'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sendPasswordResetEmail, requestPasswordReset, RESET_PATH } = require('../lib/password-reset');
const { hashToken, isToken } = require('../lib/tokens');

function fakePool(users = {}) {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/^SELECT id, email, display_name FROM users/.test(sql)) {
        const u = users[params[0]];
        return { rows: u ? [u] : [] };
      }
      return { rows: [], rowCount: 0 };
    },
  };
}
function fakeMailer() {
  const sent = [];
  return { sent, send: async (mail) => { sent.push(mail); return { sent: true, messageId: 'm1' }; } };
}
const meaza = { id: 7, email: 'meaza@example.com', display_name: 'Meaza G.' };
const appUrl = 'https://qinebet.example';

test('creates a reset_password token and emails a link to it', async () => {
  const pool = fakePool();
  const mailer = fakeMailer();
  await sendPasswordResetEmail({ pool, mailer, appUrl }, meaza);
  const mail = mailer.sent[0];
  assert.equal(mail.to, 'meaza@example.com');
  assert.equal(mail.toName, 'Meaza G.');
  assert.equal(mail.subject, 'Reset your Qinebet password');
  assert.match(mail.text, /^Hello Meaza G\.,/);
  assert.match(mail.text, /expires in 1 hour/);
  const [, token] = new RegExp(`https://qinebet\\.example${RESET_PATH}\\?token=([^\\s]+)`).exec(mail.text);
  assert.ok(isToken(token));
  const insert = pool.calls.find((c) => /^INSERT INTO email_tokens/.test(c.sql));
  assert.equal(insert.params[0], hashToken(token));
  assert.equal(insert.params[1], 7);
  assert.equal(insert.params[2], 'reset_password');
  assert.ok(!JSON.stringify(pool.calls).includes(token), 'raw token never reaches the database');
  // 1 hour from now, not 24
  const ms = insert.params[3].getTime() - Date.now();
  assert.ok(ms > 59 * 60 * 1000 && ms <= 60 * 60 * 1000, 'expires in about an hour');
});

test('older unused reset tokens for the user are removed first', async () => {
  const pool = fakePool();
  await sendPasswordResetEmail({ pool, mailer: fakeMailer(), appUrl }, meaza);
  const del = pool.calls.find((c) => /^DELETE FROM email_tokens/.test(c.sql));
  assert.deepEqual(del.params, [7, 'reset_password']);
});

test('without APP_URL or a mailer it throws before touching the database', async () => {
  const pool = fakePool();
  await assert.rejects(sendPasswordResetEmail({ pool, mailer: fakeMailer(), appUrl: null }, meaza), /APP_URL/);
  await assert.rejects(sendPasswordResetEmail({ pool, appUrl }, meaza), /mailer/);
  assert.equal(pool.calls.length, 0);
});

test('requestPasswordReset: known email sends and returns true', async () => {
  const mailer = fakeMailer();
  const pool = fakePool({ 'meaza@example.com': meaza });
  assert.equal(await requestPasswordReset({ pool, mailer, appUrl }, 'meaza@example.com'), true);
  assert.equal(mailer.sent.length, 1);
});

test('requestPasswordReset: unknown email returns false, sends nothing, creates no token', async () => {
  const mailer = fakeMailer();
  const pool = fakePool();
  assert.equal(await requestPasswordReset({ pool, mailer, appUrl }, 'nobody@example.com'), false);
  assert.equal(mailer.sent.length, 0);
  assert.ok(!pool.calls.some((c) => /email_tokens/.test(c.sql)));
});

test('requestPasswordReset: a send failure is thrown to the caller', async () => {
  const mailer = { send: async () => { throw new Error('Brevo refused the email (HTTP 401)'); } };
  const pool = fakePool({ 'meaza@example.com': meaza });
  await assert.rejects(requestPasswordReset({ pool, mailer, appUrl }, 'meaza@example.com'), /Brevo refused/);
});
