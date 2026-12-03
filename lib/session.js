'use strict';

const { newToken, isToken, hashToken } = require('./tokens');

const COOKIE_NAME = 'qb_sid';
const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
function readCookie(header, name) {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

function cookieOptions(secure) {
  return { httpOnly: true, sameSite: 'lax', secure, path: '/' };
}

// Stores a new session and returns the raw token (only ever sent to the browser).
async function createSession(pool, userId, now = Date.now()) {
  const token = newToken();
  const expiresAt = new Date(now + SESSION_MS);
  await pool.query(
    'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
    [hashToken(token), userId, expiresAt]
  );
  return { token, expiresAt };
}

// Returns the user for a valid, unexpired session token, or null.
async function findUserBySession(pool, token) {
  if (!isToken(token)) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.display_name, u.role, u.email_verified_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [hashToken(token)]
  );
  return rows[0] || null;
}

async function destroySession(pool, token) {
  if (!isToken(token)) return;
  await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
}

async function deleteExpiredSessions(pool) {
  const { rowCount } = await pool.query('DELETE FROM sessions WHERE expires_at <= now()');
  return rowCount;
}

function setSessionCookie(res, session, secure) {
  res.cookie(COOKIE_NAME, session.token, { ...cookieOptions(secure), expires: session.expiresAt });
}

function clearSessionCookie(res, secure) {
  res.clearCookie(COOKIE_NAME, cookieOptions(secure));
}

// Sets req.user (or null), req.sessionToken, and res.locals.user.
// Does not touch the database when there is no session cookie.
function loadSession(pool) {
  return async (req, res, next) => {
    req.user = null;
    req.sessionToken = null;
    res.locals.user = null;
    const token = readCookie(req.headers.cookie, COOKIE_NAME);
    if (!token) return next();
    try {
      const user = await findUserBySession(pool, token);
      if (user) {
        req.user = user;
        req.sessionToken = token;
        res.locals.user = user;
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = {
  COOKIE_NAME,
  SESSION_DAYS,
  hashToken,
  readCookie,
  createSession,
  findUserBySession,
  destroySession,
  deleteExpiredSessions,
  setSessionCookie,
  clearSessionCookie,
  loadSession,
};
