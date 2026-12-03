'use strict';

// Brevo itself is not contacted: a fake fetch stands in. A real send is
// tested by the owner in T3.17.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMailer, BREVO_URL } = require('../lib/email');
const { loadConfig } = require('../lib/config');

const KEY = 'xkeysib-secret-test-key';
const live = { brevoApiKey: KEY, brevoSenderEmail: 'hello@qinebet.example', brevoSenderName: 'Qinebet', isProduction: true };
const msg = { to: 'reader@example.com', subject: 'Verify your email', text: 'Open https://qinebet.example/verify?token=abc' };

function fakeFetch(status, json) {
  const calls = [];
  const fn = async (url, options) => {
    calls.push({ url, options });
    return { ok: status >= 200 && status < 300, status, json: async () => json };
  };
  fn.calls = calls;
  return fn;
}

test('sends the expected request to Brevo and returns the message id', async () => {
  const f = fakeFetch(201, { messageId: '<abc@smtp-relay>' });
  const result = await createMailer(live, f).send({ ...msg, toName: 'ሜአዛ', html: '<p>Hi</p>' });
  assert.deepEqual(result, { sent: true, messageId: '<abc@smtp-relay>' });
  const { url, options } = f.calls[0];
  assert.equal(url, BREVO_URL);
  assert.equal(options.method, 'POST');
  assert.equal(options.headers['api-key'], KEY);
  assert.equal(options.headers['content-type'], 'application/json');
  assert.ok(options.signal, 'has a timeout');
  const body = JSON.parse(options.body);
  assert.deepEqual(body.sender, { email: 'hello@qinebet.example', name: 'Qinebet' });
  assert.deepEqual(body.to, [{ email: 'reader@example.com', name: 'ሜአዛ' }]);
  assert.equal(body.subject, 'Verify your email');
  assert.equal(body.textContent, msg.text);
  assert.equal(body.htmlContent, '<p>Hi</p>');
});

test('recipient name and html are optional', async () => {
  const f = fakeFetch(201, {});
  const result = await createMailer(live, f).send(msg);
  assert.equal(result.messageId, null);
  const body = JSON.parse(f.calls[0].options.body);
  assert.deepEqual(body.to, [{ email: 'reader@example.com' }]);
  assert.equal('htmlContent' in body, false);
});

test('no API key outside production: logs the email and does not call Brevo', async () => {
  const f = fakeFetch(201, {});
  const lines = [];
  const mailer = createMailer({ ...live, brevoApiKey: null, isProduction: false }, f, (l) => lines.push(l));
  assert.deepEqual(await mailer.send(msg), { sent: false, logged: true });
  assert.equal(f.calls.length, 0);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /To: reader@example\.com/);
  assert.match(lines[0], /verify\?token=abc/);
});

test('no API key in production: refuses, and nothing is logged or sent', async () => {
  const f = fakeFetch(201, {});
  const lines = [];
  const mailer = createMailer({ ...live, brevoApiKey: null }, f, (l) => lines.push(l));
  await assert.rejects(mailer.send(msg), /not configured/);
  assert.equal(f.calls.length, 0);
  assert.equal(lines.length, 0);
});

test('Brevo errors are reported with status and message, never the key or the email body', async () => {
  const f = fakeFetch(401, { code: 'unauthorized', message: 'Key not found' });
  await assert.rejects(createMailer(live, f).send(msg), (err) => {
    assert.match(err.message, /HTTP 401: Key not found/);
    assert.ok(!err.message.includes(KEY));
    assert.ok(!err.message.includes('verify?token'));
    return true;
  });
  const noJson = { ok: false, status: 500, json: async () => { throw new Error('bad json'); } };
  await assert.rejects(createMailer(live, async () => noJson).send(msg), /HTTP 500\)/);
});

test('network failures and timeouts become clear errors without the key', async () => {
  const down = async () => { throw new Error('getaddrinfo ENOTFOUND api.brevo.com'); };
  await assert.rejects(createMailer(live, down).send(msg), /Could not reach Brevo: getaddrinfo/);
  const slow = async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); };
  await assert.rejects(createMailer(live, slow).send(msg), /timed out/);
});

test('bad input is refused before any request', async () => {
  const f = fakeFetch(201, {});
  const mailer = createMailer(live, f);
  for (const bad of [
    { ...msg, to: '' }, { ...msg, to: 'a@b.co\nBcc: x@y.co' }, { ...msg, subject: 'hi\r\nBcc: x' },
    { ...msg, subject: '' }, { ...msg, text: '' }, { ...msg, text: undefined }, { ...msg, toName: 'a\nb' },
  ]) {
    await assert.rejects(mailer.send(bad), /Email /, JSON.stringify(bad));
  }
  assert.equal(f.calls.length, 0);
});

test('config: email settings are optional, but a key needs a sender', () => {
  const base = { DATABASE_URL: 'postgres://u:p@h:5432/d' };
  const c = loadConfig(base);
  assert.equal(c.brevoApiKey, null);
  assert.equal(c.brevoSenderName, 'Qinebet');
  assert.throws(() => loadConfig({ ...base, BREVO_API_KEY: 'k' }), /BREVO_SENDER_EMAIL is required/);
  assert.throws(() => loadConfig({ ...base, BREVO_SENDER_EMAIL: 'nope' }), /not a valid email/);
  const ok = loadConfig({ ...base, BREVO_API_KEY: 'k', BREVO_SENDER_EMAIL: 'a@b.co', BREVO_SENDER_NAME: 'Q' });
  assert.deepEqual([ok.brevoApiKey, ok.brevoSenderEmail, ok.brevoSenderName], ['k', 'a@b.co', 'Q']);
});

test('the API key is not exposed by the config error messages', () => {
  const base = { DATABASE_URL: 'postgres://u:p@h:5432/d', BREVO_API_KEY: KEY };
  try { loadConfig(base); assert.fail('should throw'); } catch (err) { assert.ok(!err.message.includes(KEY)); }
});
