'use strict';

// Random tokens shared by sessions, CSRF and email links.
// A token is 32 random bytes as base64url (always 43 characters). Only its
// SHA-256 hash is stored in the database; the raw value is only ever sent to
// the browser or put in an email.

const crypto = require('node:crypto');

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function isToken(value) {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

const PURPOSES = Object.freeze({ VERIFY_EMAIL: 'verify_email', RESET_PASSWORD: 'reset_password' });

const HOUR = 60 * 60 * 1000;
const TTL_MS = Object.freeze({
  [PURPOSES.VERIFY_EMAIL]: 24 * HOUR,
  [PURPOSES.RESET_PASSWORD]: 1 * HOUR,
});

// Creates a single-use token for a user and returns the raw token (to put in the
// email link). Older unused tokens for the same user and purpose stop working,
// so only the newest link is valid. Using the token is added in T3.11 and T4.2.
async function createEmailToken(pool, userId, purpose, now = Date.now()) {
  if (!Object.hasOwn(TTL_MS, purpose)) throw new Error(`Unknown token purpose: ${purpose}`);
  await pool.query(
    'DELETE FROM email_tokens WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL',
    [userId, purpose]
  );
  const token = newToken();
  const expiresAt = new Date(now + TTL_MS[purpose]);
  await pool.query(
    'INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at) VALUES ($1, $2, $3, $4)',
    [hashToken(token), userId, purpose, expiresAt]
  );
  return { token, expiresAt };
}

async function deleteExpiredEmailTokens(pool) {
  const { rowCount } = await pool.query('DELETE FROM email_tokens WHERE expires_at <= now()');
  return rowCount;
}

module.exports = { PURPOSES, TTL_MS, newToken, isToken, hashToken, createEmailToken, deleteExpiredEmailTokens };
