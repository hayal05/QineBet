'use strict';

// Password hashing with Node's built-in scrypt. No extra dependency.
//
// Stored format (one text column):  scrypt$N$r$p$<salt base64>$<hash base64>
// The parameters live inside the string, so they can be raised later and old
// hashes keep working. Use needsRehash() after a successful login to upgrade.

const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);

// OWASP-listed scrypt setting: N=2^15, r=8, p=3 (about 32 MB per hash).
const DEFAULT_PARAMS = Object.freeze({ N: 32768, r: 8, p: 3 });
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
// Limits hashing work per request. Longer passwords are refused, not truncated.
const MAX_PASSWORD_LENGTH = 128;
// Hard ceilings so a corrupted stored value can never trigger a huge computation.
const LIMITS = Object.freeze({ maxN: 2 ** 20, maxR: 32, maxP: 16 });

// NFKC makes the same visible password hash the same on every device.
function prepare(password) {
  if (typeof password !== 'string' || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
    return null;
  }
  return password.normalize('NFKC');
}

// scrypt needs about 128 * N * r bytes; Node's default cap (32 MB) is too tight.
function maxmemFor({ N, r }) {
  return 128 * N * r * 2 + 1024 * 1024;
}

async function derive(password, salt, { N, r, p }) {
  return scrypt(password, salt, KEY_LENGTH, { N, r, p, maxmem: maxmemFor({ N, r }) });
}

async function hashPassword(password, params = DEFAULT_PARAMS) {
  const prepared = prepare(password);
  if (prepared === null) {
    throw new Error(`Password must be a string of 1 to ${MAX_PASSWORD_LENGTH} characters`);
  }
  const salt = crypto.randomBytes(SALT_LENGTH);
  const key = await derive(prepared, salt, params);
  return ['scrypt', params.N, params.r, params.p, salt.toString('base64'), key.toString('base64')].join('$');
}

function parseHash(stored) {
  if (typeof stored !== 'string') return null;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null;
  const [, n, r, p, saltB64, keyB64] = parts;
  const params = { N: Number(n), r: Number(r), p: Number(p) };
  const validParams =
    Number.isInteger(params.N) && params.N >= 2 && params.N <= LIMITS.maxN && (params.N & (params.N - 1)) === 0 &&
    Number.isInteger(params.r) && params.r >= 1 && params.r <= LIMITS.maxR &&
    Number.isInteger(params.p) && params.p >= 1 && params.p <= LIMITS.maxP;
  if (!validParams) return null;
  const salt = Buffer.from(saltB64, 'base64');
  const key = Buffer.from(keyB64, 'base64');
  if (salt.length === 0 || key.length !== KEY_LENGTH) return null;
  return { params, salt, key };
}

// Returns true or false. Never throws on bad input: a wrong, empty, too long
// or malformed value is simply "no match".
async function verifyPassword(password, stored) {
  const prepared = prepare(password);
  const parsed = parseHash(stored);
  if (prepared === null || parsed === null) return false;
  const candidate = await derive(prepared, parsed.salt, parsed.params);
  return crypto.timingSafeEqual(candidate, parsed.key);
}

// True if the stored hash uses weaker settings than the current defaults.
function needsRehash(stored, target = DEFAULT_PARAMS) {
  const parsed = parseHash(stored);
  if (parsed === null) return true;
  const { N, r, p } = parsed.params;
  return N < target.N || r < target.r || p < target.p;
}

module.exports = { hashPassword, verifyPassword, needsRehash, MAX_PASSWORD_LENGTH, DEFAULT_PARAMS };
