'use strict';

const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const { healthRouter } = require('./routes/health');
const { pagesRouter } = require('./routes/pages');
const { authRouter } = require('./routes/auth');
const { profileRouter } = require('./routes/profile');
const { t } = require('./lib/strings');
const { navItemsFor } = require('./lib/nav');
const { loadSession } = require('./lib/session');
const { initialOf } = require('./lib/avatar');
const { renderBody } = require('./lib/text');
const { formatDay } = require('./lib/dates');
const { browseRouter } = require('./routes/browse');
const { legalRouter } = require('./routes/legal');
const { communityRouter } = require('./routes/community');
const { deliveryUrl, deliverySrcset } = require('./lib/cloudinary');
const { writeRouter } = require('./routes/write');
const { csrf } = require('./lib/csrf');
const { parseCover } = require('./lib/upload');
const { AUTH_PATHS, authLimiter } = require('./lib/rate-limit');

function createApp({ pool, isProduction = false, authLimit, mailer, appUrl, cloudinary, viewSalt, writeLimit }) {
  const app = express();

  // Render sits behind a proxy; needed later for correct client IPs.
  app.set('trust proxy', 1);

  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  app.disable('x-powered-by');

  // Helmet's default policy, plus Cloudinary as an image source (cover images are served from there)
  // and no inline styles.
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        ...helmet.contentSecurityPolicy.getDefaultDirectives(),
        'img-src': ["'self'", 'data:', 'https://res.cloudinary.com'],
        // No inline styles or scripts anywhere (views use classes in main.css).
        'style-src': ["'self'"],
      },
    },
  }));
  app.use(express.static(path.join(__dirname, 'public'), {
    setHeaders(res, file) {
      // Fonts never change under the same name; CSS and images may.
      res.setHeader('Cache-Control', file.endsWith('.woff2')
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600');
    },
  }));

  app.use((req, res, next) => {
    res.locals.t = t;
    res.locals.initialOf = initialOf;
    res.locals.renderBody = renderBody;
    res.locals.formatDay = formatDay;
    res.locals.coverUrl = deliveryUrl;
    res.locals.coverSrcset = deliverySrcset;
    res.locals.navItems = navItemsFor(null); // signed-out nav until the session is known
    res.locals.path = req.path;
    next();
  });

  app.use('/healthz', healthRouter(pool));

  // Before body parsing and CSRF, so abusive requests are rejected cheaply.
  app.use(AUTH_PATHS, authLimiter({ limit: authLimit }));

  app.use(loadSession(pool));
  app.use((req, res, next) => {
    res.locals.navItems = navItemsFor(req.user);
    next();
  });
  // A post can be up to 100000 characters; as a form that is far over the default 100 KB
  // (Amharic is 3 bytes a character, and a form encodes each byte as %XX). Only signed-in
  // people get the bigger limit, so a visitor cannot make the server read 2 MB. It covers
  // writing a post (/write) and saving an edit (/posts/:id/edit).
  const bigForm = express.urlencoded({ extended: false, limit: '2mb' });
  app.use(['/write', '/posts'], (req, res, next) => (req.user ? bigForm(req, res, next) : next()));
  // Forms with a cover image are multipart (T6.2). Parsed here, before the CSRF check, so the token
  // field is in req.body; signed-in people only, so a visitor cannot make the server read a file.
  const coverParser = parseCover();
  app.use(['/write', '/posts'], (req, res, next) => (req.user ? coverParser(req, res, next) : next()));
  app.use(express.urlencoded({ extended: false }));
  app.use(csrf({ secure: isProduction }));

  app.use(authRouter(pool, { mailer, appUrl, secure: isProduction }));

  app.use(profileRouter(pool));

  app.use(writeRouter(pool, { cloudinary, writeLimit }));

  // Comments and reactions (Tasks 9 and 10).
  app.use(communityRouter(pool));

  // Public reading pages: home and articles (Task 7).
  app.use(pagesRouter(pool, { appUrl, viewSalt }));

  // Categories (T8.1, T8.2).
  app.use(browseRouter(pool, { appUrl }));

  // Terms and Privacy.
  app.use(legalRouter());

  app.use((req, res) => {
    res.status(404).render('pages/404', { title: t('error.notFoundTitle'), noindex: true });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    // Only the message is logged (never the request body, cookies or keys), and nothing about the error
    // reaches the browser: no message, no stack.
    console.error('Unhandled error:', err && err.message);
    if (res.headersSent) return next(err);
    const status = err && err.status >= 400 && err.status < 500 ? err.status : 500;
    const key = status === 413 ? 'error.tooLarge' : status >= 500 ? 'error.server' : 'error.badRequest';
    res.status(status);
    res.set('Cache-Control', 'no-store');
    res.render('pages/error', { title: t(`${key}Title`), message: t(`${key}Body`), noindex: true }, (renderErr, html) => {
      if (renderErr) return res.type('text').send('Something went wrong');
      return res.send(html);
    });
  });

  return app;
}

module.exports = { createApp };
