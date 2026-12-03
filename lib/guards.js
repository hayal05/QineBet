'use strict';

// Route guards. They rely on req.user, which loadSession (lib/session.js) sets
// on every request from the database, so a person who just confirmed their
// email, or just signed out, is treated correctly on the very next request.
//
//   router.get('/account', requireLogin, handler)
//   router.post('/write', requireVerified, handler)   // Task 5
//
// Never skip these on a route that changes data: the checks must happen on
// the server, whatever the page shows or hides.

// Signed in (verified or not), otherwise sent to the login page.
function requireLogin(req, res, next) {
  if (!req.user) return res.redirect(303, '/login');
  return next();
}

// Signed in AND email confirmed. Signed out goes to the login page; signed in
// but unconfirmed gets a 403 page that points to the account page, where a new
// confirmation link can be requested.
function requireVerified(req, res, next) {
  if (!req.user) return res.redirect(303, '/login');
  if (!req.user.email_verified_at) {
    res.set('Cache-Control', 'no-store');
    return res.status(403).render('pages/verify-required', {
      title: res.locals.t('error.verifyRequiredTitle'),
      noindex: true,
    });
  }
  return next();
}

module.exports = { requireLogin, requireVerified };
