'use strict';

const { PURPOSES, isToken, hashToken } = require('../lib/tokens');

// Inserts a user. Returns the new id, or null if the email is already taken
// (case-insensitive, enforced by the unique index so two requests at once
// cannot both succeed). Any other database error is thrown.
async function createUser(pool, { email, passwordHash, displayName }) {
  try {
    const { rows } = await pool.query(
      'INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3) RETURNING id',
      [email, passwordHash, displayName]
    );
    return rows[0].id;
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'users_email_lower_key') return null;
    throw err;
  }
}

// For login: the user's id and password hash by email (case-insensitive, the
// same index as registration), or null. Callers must have trimmed the email.
async function findUserForLogin(pool, email) {
  const { rows } = await pool.query(
    'SELECT id, password_hash FROM users WHERE lower(email) = lower($1)',
    [email]
  );
  return rows[0] || null;
}

// For password reset: id, email and display name by email (case-insensitive),
// or null. Callers must have trimmed the email.
async function findUserForReset(pool, email) {
  const { rows } = await pool.query(
    'SELECT id, email, display_name FROM users WHERE lower(email) = lower($1)',
    [email]
  );
  return rows[0] || null;
}

// What anyone may see about a person: name, bio and when they joined. Never the
// email, password hash or role. `id` must be a decimal string of up to 15 digits
// (so it always fits the database's bigint); anything else returns null without
// touching the database. Returns null when there is no such user.
async function findPublicProfile(pool, id) {
  if (typeof id !== 'string' || !/^[1-9][0-9]{0,14}$/.test(id)) return null;
  const { rows } = await pool.query(
    'SELECT id, display_name, bio, created_at FROM users WHERE id = $1',
    [id]
  );
  return rows[0] || null;
}

// Saves a person's own display name and bio (already validated and trimmed).
// Changes nothing else about the account. Returns true if the user exists.
async function updateProfile(pool, id, { displayName, bio }) {
  const { rowCount } = await pool.query(
    'UPDATE users SET display_name = $2, bio = $3, updated_at = now() WHERE id = $1',
    [id, displayName, bio]
  );
  return rowCount === 1;
}

// Uses a verification token and marks its user verified, in ONE statement, so
// the two cannot get out of step and two requests with the same token cannot
// both succeed (only the one that flips used_at from NULL gets a row back).
// Returns the user id, or null if the token is unknown, expired, already used,
// or not a verification token. An already-verified user keeps the first date.
async function verifyEmailWithToken(pool, token) {
  if (!isToken(token)) return null;
  const { rows } = await pool.query(
    `WITH used AS (
       UPDATE email_tokens SET used_at = now()
        WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
       RETURNING user_id
     )
     UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()), updated_at = now()
       FROM used WHERE users.id = used.user_id
     RETURNING users.id`,
    [hashToken(token), PURPOSES.VERIFY_EMAIL]
  );
  return rows.length ? rows[0].id : null;
}

// Uses a reset token, sets the new password hash and ends ALL of that user's
// sessions, in ONE statement: the token cannot be used twice (only the request
// that flips used_at from NULL gets a row), and the new password and the
// sign-out of every browser happen together or not at all.
// Returns the user id, or null if the token is unknown, expired, already used,
// or not a reset token. The caller hashes the password first.
async function resetPasswordWithToken(pool, token, passwordHash) {
  if (!isToken(token)) return null;
  const { rows } = await pool.query(
    `WITH used AS (
       UPDATE email_tokens SET used_at = now()
        WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
       RETURNING user_id
     ), changed AS (
       UPDATE users SET password_hash = $3, updated_at = now()
         FROM used WHERE users.id = used.user_id
       RETURNING users.id
     ), ended AS (
       DELETE FROM sessions WHERE user_id IN (SELECT id FROM changed)
     )
     SELECT id FROM changed`,
    [hashToken(token), PURPOSES.RESET_PASSWORD, passwordHash]
  );
  return rows.length ? rows[0].id : null;
}

module.exports = { createUser, findUserForLogin, findUserForReset, findPublicProfile, updateProfile, verifyEmailWithToken, resetPasswordWithToken };
