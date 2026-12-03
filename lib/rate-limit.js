'use strict';

const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

// Paths that take a password or send an email. Add new ones here as they are built.
const AUTH_PATHS = ['/register', '/login', '/forgot-password', '/reset-password', '/resend-verification'];

// Counts submissions (POST) per IP address, in memory. This is enough while the
// app runs as one instance; the counts reset when it restarts. The limit is not
// tiny because many mobile users can share one IP address behind their carrier.
function authLimiter({ limit = 20, windowMs = 15 * 60 * 1000 } = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: (req) => req.method !== 'POST',
    handler: (req, res) => {
      res.status(429).render('pages/429', { title: res.locals.t('error.tooManyTitle'), noindex: true });
    },
  });
}

// For signed-in actions such as commenting and liking: counted per person (falls back to the address).
function userLimiter({ limit = 10, windowMs = 60 * 1000 } = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => (req.user ? `u${req.user.id}` : ipKeyGenerator(req.ip)),
    handler: (req, res) => {
      res.status(429).render('pages/429', { title: res.locals.t('error.tooManyTitle'), noindex: true });
    },
  });
}

module.exports = { AUTH_PATHS, authLimiter, userLimiter };
