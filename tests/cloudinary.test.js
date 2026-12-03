'use strict';

// Cloudinary itself is not contacted: a fake fetch stands in. A real upload is
// tested by the owner once an account exists.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createCloudinary, sign, uploadUrl, destroyUrl, FOLDER, MAX_BYTES } = require('../lib/cloudinary');
const { loadConfig } = require('../lib/config');

const SECRET = 'super-secret-value';
const cfg = { cloudName: 'democloud', cloudApiKey: '123456', cloudApiSecret: SECRET };
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const NOW = () => 1700000000123;

function fakeFetch(status, json) {
  const calls = [];
  const fn = async (url, options) => {
    calls.push({ url, options });
    return { ok: status >= 200 && status < 300, status, json: async () => json };
  };
  fn.calls = calls;
  return fn;
}

const okAnswer = { secure_url: 'https://res.cloudinary.com/democloud/image/upload/v1/qinebet/covers/abc.png', public_id: 'qinebet/covers/abc' };

test('sign matches the documented algorithm (sorted params + secret, SHA-1)', () => {
  const expected = crypto.createHash('sha1').update(`folder=qinebet/covers&timestamp=1700000000${SECRET}`).digest('hex');
  assert.equal(sign({ timestamp: '1700000000', folder: 'qinebet/covers' }, SECRET), expected);
});

test('uploads one signed request and returns only url and public id', async () => {
  const f = fakeFetch(200, okAnswer);
  const result = await createCloudinary(cfg, f, NOW).upload({ buffer: png, mimetype: 'image/png' });
  assert.deepEqual(result, { url: okAnswer.secure_url, publicId: okAnswer.public_id });
  assert.equal(f.calls.length, 1);
  const { url, options } = f.calls[0];
  assert.equal(url, uploadUrl('democloud'));
  assert.equal(options.method, 'POST');
  assert.ok(options.signal, 'has a timeout');
  const form = options.body;
  assert.equal(form.get('api_key'), '123456');
  assert.equal(form.get('timestamp'), '1700000000');
  assert.equal(form.get('folder'), FOLDER);
  assert.equal(form.get('signature'), sign({ folder: FOLDER, timestamp: '1700000000' }, SECRET));
  assert.equal(form.get('file').type, 'image/png');
  assert.equal(form.get('file').size, png.length);
});

test('the API secret is never sent', async () => {
  const f = fakeFetch(200, okAnswer);
  await createCloudinary(cfg, f, NOW).upload({ buffer: png, mimetype: 'image/png' });
  const form = f.calls[0].options.body;
  for (const [, value] of form.entries()) {
    if (typeof value === 'string') assert.equal(value.includes(SECRET), false);
  }
  assert.equal(form.has('api_secret'), false);
});

test('not configured: throws and does not call Cloudinary', async () => {
  const f = fakeFetch(200, okAnswer);
  const c = createCloudinary({ cloudName: null, cloudApiKey: null, cloudApiSecret: null }, f, NOW);
  assert.equal(c.configured, false);
  await assert.rejects(c.upload({ buffer: png, mimetype: 'image/png' }), /not configured/);
  assert.equal(f.calls.length, 0);
});

test('rejects a missing, empty or oversized file before calling Cloudinary', async () => {
  const f = fakeFetch(200, okAnswer);
  const c = createCloudinary(cfg, f, NOW);
  await assert.rejects(c.upload({ buffer: Buffer.alloc(0), mimetype: 'image/png' }), /needs a file/);
  await assert.rejects(c.upload({ buffer: 'text', mimetype: 'image/png' }), /needs a file/);
  await assert.rejects(c.upload({ buffer: Buffer.alloc(MAX_BYTES + 1), mimetype: 'image/png' }), /too large/);
  assert.equal(f.calls.length, 0);
});

test('Cloudinary refusing the image gives a short error without the secret', async () => {
  const f = fakeFetch(401, { error: { message: 'Invalid Signature' } });
  await assert.rejects(
    createCloudinary(cfg, f, NOW).upload({ buffer: png, mimetype: 'image/png' }),
    (err) => /HTTP 401: Invalid Signature/.test(err.message) && !err.message.includes(SECRET),
  );
});

test('network failure and timeout are reported plainly', async () => {
  const boom = async () => { throw new Error('socket hang up'); };
  await assert.rejects(createCloudinary(cfg, boom, NOW).upload({ buffer: png }), /Could not reach Cloudinary: socket hang up/);
  const slow = async () => { const e = new Error('x'); e.name = 'TimeoutError'; throw e; };
  await assert.rejects(createCloudinary(cfg, slow, NOW).upload({ buffer: png }), /timed out/);
});

test('an answer without an https url or public id is refused', async () => {
  for (const bad of [{}, { secure_url: 'http://x/y.png', public_id: 'a' }, { secure_url: 'https://x/y.png' }, { secure_url: 'https://x/y.png', public_id: '' }]) {
    await assert.rejects(createCloudinary(cfg, fakeFetch(200, bad), NOW).upload({ buffer: png }), /unexpected answer/);
  }
});

test('config: all three Cloudinary values or none', () => {
  const base = { DATABASE_URL: 'postgres://u:p@h:5432/d' };
  const none = loadConfig(base);
  assert.equal(none.cloudName, null);
  const all = loadConfig({ ...base, CLOUDINARY_CLOUD_NAME: 'democloud', CLOUDINARY_API_KEY: '1', CLOUDINARY_API_SECRET: 's' });
  assert.equal(all.cloudName, 'democloud');
  assert.equal(all.cloudApiSecret, 's');
  assert.throws(() => loadConfig({ ...base, CLOUDINARY_CLOUD_NAME: 'democloud' }), /must be set together/);
  assert.throws(() => loadConfig({ ...base, CLOUDINARY_CLOUD_NAME: 'bad/name', CLOUDINARY_API_KEY: '1', CLOUDINARY_API_SECRET: 's' }), /CLOUDINARY_CLOUD_NAME/);
});

// ---- remove (T6.5) ----------------------------------------------------------

test('remove sends one signed destroy request for the public id and never the secret', async () => {
  const f = fakeFetch(200, { result: 'ok' });
  await createCloudinary(cfg, f, NOW).remove('qinebet/covers/abc');
  assert.equal(f.calls.length, 1);
  const { url, options } = f.calls[0];
  assert.equal(url, destroyUrl('democloud'));
  assert.equal(url, 'https://api.cloudinary.com/v1_1/democloud/image/destroy');
  assert.equal(options.method, 'POST');
  assert.ok(options.signal, 'has a timeout');
  const form = options.body;
  assert.equal(form.get('public_id'), 'qinebet/covers/abc');
  assert.equal(form.get('api_key'), '123456');
  assert.equal(form.get('timestamp'), '1700000000');
  assert.equal(form.get('signature'), sign({ public_id: 'qinebet/covers/abc', timestamp: '1700000000' }, SECRET));
  for (const [, value] of form.entries()) assert.equal(String(value).includes(SECRET), false);
  assert.equal(form.has('api_secret'), false);
});

test('remove: an image that is already gone counts as done', async () => {
  await createCloudinary(cfg, fakeFetch(200, { result: 'not found' }), NOW).remove('qinebet/covers/abc');
});

test('remove: any other answer, a refusal or a network failure throws a short error without the secret', async () => {
  await assert.rejects(createCloudinary(cfg, fakeFetch(200, { result: 'error' }), NOW).remove('qinebet/covers/abc'), /unexpected answer/);
  await assert.rejects(createCloudinary(cfg, fakeFetch(200, {}), NOW).remove('qinebet/covers/abc'), /unexpected answer/);
  await assert.rejects(
    createCloudinary(cfg, fakeFetch(401, { error: { message: 'Invalid Signature' } }), NOW).remove('qinebet/covers/abc'),
    (err) => /HTTP 401: Invalid Signature/.test(err.message) && !err.message.includes(SECRET),
  );
  const boom = async () => { throw new Error('socket hang up'); };
  await assert.rejects(createCloudinary(cfg, boom, NOW).remove('qinebet/covers/abc'), /Could not reach Cloudinary: socket hang up/);
  const slow = async () => { const e = new Error('x'); e.name = 'TimeoutError'; throw e; };
  await assert.rejects(createCloudinary(cfg, slow, NOW).remove('qinebet/covers/abc'), /timed out/);
});

test('remove: only images inside the cover folder can be removed, and nothing is sent otherwise', async () => {
  const f = fakeFetch(200, { result: 'ok' });
  const c = createCloudinary(cfg, f, NOW);
  for (const bad of [undefined, null, '', 42, {}, ['qinebet/covers/a'], 'abc', 'other/folder/abc', 'qinebet/covers/', 'qinebet/covers/a/b', 'qinebet/covers/../x', 'qinebet/coversX/abc', 'qinebet/covers/a b', 'qinebet/covers/a&b=c', '/qinebet/covers/abc']) {
    await assert.rejects(c.remove(bad), /outside the cover folder/, String(bad));
  }
  assert.equal(f.calls.length, 0);
});

test('remove: not configured throws and does not call Cloudinary', async () => {
  const f = fakeFetch(200, { result: 'ok' });
  const c = createCloudinary({ cloudName: null, cloudApiKey: null, cloudApiSecret: null }, f, NOW);
  await assert.rejects(c.remove('qinebet/covers/abc'), /not configured/);
  assert.equal(f.calls.length, 0);
});

test('a public id that upload() returns for the cover folder is accepted by remove', async () => {
  const f = fakeFetch(200, { result: 'ok' });
  await createCloudinary(cfg, f, NOW).remove(okAnswer.public_id);
  assert.equal(f.calls.length, 1);
});
