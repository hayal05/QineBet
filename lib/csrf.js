'use strict';

// CSRF protection by double submit: a random token lives in a cookie and must
// be sent back in the form field `_csrf`. A site on another origin can make the
// browser send the cookie but cannot read it, so it cannot fill in the field.
// The cookie is SameSite=Lax as well. Templates call csrfToken() inside forms;
// the cookie is only set when a page actually asks for a token, so pages
// without forms stay cookie-free.

const crypto = require('node:crypto');
const { readCookie } = require('./session');
const { newToken, isToken } = require('./tokens');

const COOKIE_NAME = 'qb_csrf';
const FIELD_NAME = '_csrf';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function sameToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function csrf({ secure = false } = {}) {
  return (req, res, next) => {
    const cookieToken = readCookie(req.headers.cookie, COOKIE_NAME);
    const validCookie = isToken(cookieToken) ? cookieToken : null;

    // For templates: <%= csrfToken() %>. Creates the cookie on first use.
    let current = validCookie;
    res.locals.csrfToken = () => {
      if (!current) {
        current = newToken();
        res.cookie(COOKIE_NAME, current, { httpOnly: true, sameSite: 'lax', secure, path: '/' });
      }
      return current;
    };

    if (SAFE_METHODS.has(req.method)) return next();

    const submitted = req.body && req.body[FIELD_NAME];
    if (validCookie && sameToken(validCookie, submitted)) return next();
    return res.status(403).render('pages/403', { title: res.locals.t('error.csrfTitle'), noindex: true });
  };
}

module.exports = { COOKIE_NAME, FIELD_NAME, csrf };
