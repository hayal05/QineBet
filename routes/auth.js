'use strict';

const express = require('express');
const { t } = require('../lib/strings');
const { MAX_PASSWORD_LENGTH, hashPassword } = require('../lib/password');
const { validateProfile, MAX_BIO, validateNewPassword, validateRegistration, MIN_PASSWORD_LENGTH, MAX_DISPLAY_NAME, MAX_EMAIL, EMAIL_PATTERN } = require('../lib/validate');
const { createUser, findPublicProfile, updateProfile, verifyEmailWithToken, resetPasswordWithToken } = require('../db/users');
const { checkLogin } = require('../lib/login');
const { requireLogin, requireVerified } = require('../lib/guards');
const { createSession, destroySession, setSessionCookie, clearSessionCookie } = require('../lib/session');
const { sendVerificationEmail, resendVerificationEmail } = require('../lib/verification');
const { isToken } = require('../lib/tokens');
const { userLimiter } = require('../lib/rate-limit');
const { requestPasswordReset } = require('../lib/password-reset');

const RESEND_STATUS = { sent: 200, already_verified: 200, too_soon: 429, failed: 503 };

// Account pages. The reset form and email are here (T4.1); the page that sets the new password is here too (T4.2).
// `mailer` is from lib/email.js; `appUrl` is the public base URL for email links.
function authRouter(pool, { mailer, appUrl, secure = false } = {}) {
  const router = express.Router();
  const profileLimiter = userLimiter({ limit: 30 }); // T12.2: saving the profile, per person per minute

  // These pages hold a CSRF token, so they must never be cached or indexed.
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.locals.noindex = true;
    next();
  });

  const limits = { displayName: MAX_DISPLAY_NAME, email: MAX_EMAIL, passwordMin: MIN_PASSWORD_LENGTH, passwordMax: MAX_PASSWORD_LENGTH };
  const registerPage = (res, status, values = {}, errors = {}) =>
    res.status(status).render('pages/register', { title: t('auth.registerTitle'), limits, values, errors });

  router.get('/register', (req, res) => registerPage(res, 200));

  const safeReturnTo = (value) => value === '/write' ? '/write' : '/';
  const loginPage = (res, status, values = {}, error = null) =>
    res.status(status).render('pages/login', { title: t('auth.loginTitle'), limits, values, error });

  router.get('/login', (req, res) => {
    const returnTo = safeReturnTo(req.query.returnTo);
    return req.user ? res.redirect(303, returnTo) : loginPage(res, 200, { returnTo });
  });

  // Unverified people can sign in too (they need to reach "resend"). Every
  // failure shows the same message. Only the fixed local /write destination is
  // accepted, preventing an open redirect.
  router.post('/login', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = (typeof body.email === 'string' ? body.email : '').trim().toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';

    const userId = email.length >= 3 && email.length <= MAX_EMAIL ? await checkLogin(pool, email, password) : null;
    const returnTo = safeReturnTo(body.returnTo);
    if (userId === null) return loginPage(res, 401, { email, returnTo }, 'form.errorLogin');

    // A fresh session for every login; one already on this browser is ended.
    if (req.sessionToken) await destroySession(pool, req.sessionToken);
    setSessionCookie(res, await createSession(pool, userId), secure);
    return res.redirect(303, returnTo);
  });

  const forgotPage = (res, status, values = {}, error = null) =>
    res.status(status).render('pages/forgot-password', { title: t('auth.forgotTitle'), limits, values, error });

  router.get('/forgot-password', (req, res) => forgotPage(res, 200));

  // The same page is shown whether or not an account exists, and also when the
  // email could not be sent (logged, never shown), so the response does not
  // reveal which addresses have accounts. Only an invalid address is rejected.
  router.post('/forgot-password', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = (typeof body.email === 'string' ? body.email : '').trim().toLowerCase();
    if (email.length < 3 || email.length > MAX_EMAIL || !EMAIL_PATTERN.test(email)) {
      return forgotPage(res, 400, { email }, 'form.errorEmail');
    }
    try {
      await requestPasswordReset({ pool, mailer, appUrl }, email);
    } catch (err) {
      console.error('Password reset email not sent:', err.message);
    }
    return res.render('pages/forgot-password-sent', { title: t('auth.forgotSentTitle') });
  });

  const resetFailed = (res) => res.status(400).render('pages/reset-password-result', { title: t('auth.resetFailedTitle'), ok: false });
  const resetPage = (res, status, token, error = null) =>
    res.status(status).render('pages/reset-password', { title: t('auth.resetTitle'), limits, token, error });

  // The link from the reset email. A missing or malformed token gets the same
  // "link not valid" page as a bad one. A well-formed token is not checked here
  // (checking would not use it up, but it is only really tested on submit).
  router.get('/reset-password', (req, res) => {
    const token = req.query.token;
    return isToken(token) ? resetPage(res, 200, token) : resetFailed(res);
  });

  // Uses the token and sets the new password in one statement, which also ends
  // every session of that person. Nobody is signed in by this: they sign in
  // again with the new password.
  router.post('/reset-password', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (!isToken(body.token)) return resetFailed(res);
    const { password, error } = validateNewPassword(body);
    if (error) return resetPage(res, 400, body.token, error);

    const userId = await resetPasswordWithToken(pool, body.token, await hashPassword(password));
    if (userId === null) return resetFailed(res);
    clearSessionCookie(res, secure); // this browser's session (if any) was just ended in the database
    return res.render('pages/reset-password-result', { title: t('auth.resetDoneTitle'), ok: true });
  });

  router.post('/register', async (req, res) => {
    const { values, password, errors } = validateRegistration(req.body);
    if (Object.keys(errors).length) return registerPage(res, 400, values, errors);

    const passwordHash = await hashPassword(password);
    const id = await createUser(pool, { email: values.email, passwordHash, displayName: values.display_name });
    if (id === null) return registerPage(res, 409, values, { email: 'form.errorEmailTaken' });

    // The account exists now. If the email cannot be sent, signup still succeeds
    // and the person can ask for another one (resend, T3.12). Log the reason only.
    try {
      await sendVerificationEmail({ pool, mailer, appUrl }, { id, email: values.email, displayName: values.display_name });
    } catch (err) {
      console.error('Verification email not sent:', err.message);
    }
    return res.redirect(303, '/register/done');
  });

  router.get('/register/done', (req, res) => {
    res.render('pages/register-done', { title: t('auth.registeredTitle') });
  });

  // Basic account page. Profile editing arrives in Task 4.
  router.get('/account', requireLogin, (req, res) => {
    return res.render('pages/account', { title: t('account.title'), account: req.user });
  });

  // Edit own display name and bio. Only confirmed people may change data
  // (requireVerified runs on the server for both the form and the save). The
  // person is always the signed-in one: no id is accepted from the request.
  const editPage = (res, status, values, errors = {}) =>
    res.status(status).render('pages/edit-profile', { title: t('profile.editTitle'), limits: { displayName: MAX_DISPLAY_NAME, bio: MAX_BIO }, values, errors });

  router.get('/account/edit', requireVerified, async (req, res, next) => {
    const profile = await findPublicProfile(pool, String(req.user.id));
    if (!profile) return next();
    return editPage(res, 200, { display_name: profile.display_name, bio: profile.bio });
  });

  router.post('/account/edit', requireVerified, profileLimiter, async (req, res, next) => {
    const { values, errors } = validateProfile(req.body);
    if (Object.keys(errors).length) return editPage(res, 400, values, errors);
    const saved = await updateProfile(pool, req.user.id, { displayName: values.display_name, bio: values.bio });
    if (!saved) return next();
    return res.redirect(303, `/users/${req.user.id}`);
  });

  // POST only (with the CSRF token), so another site cannot sign anyone out by
  // linking to it. Ends this browser's session only. Always clears the cookie,
  // even when the session had already expired, and is harmless when signed out.
  router.post('/logout', async (req, res) => {
    if (req.sessionToken) await destroySession(pool, req.sessionToken);
    clearSessionCookie(res, secure);
    return res.redirect(303, '/');
  });

  // Asks for a new verification link. The button for it is on the account page
  // (views/partials/resend-verification.ejs).
  router.post('/resend-verification', requireLogin, async (req, res) => {
    let result;
    try {
      result = await resendVerificationEmail({ pool, mailer, appUrl }, {
        id: req.user.id, email: req.user.email, displayName: req.user.display_name, verified: Boolean(req.user.email_verified_at),
      });
    } catch (err) {
      console.error('Verification email not sent:', err.message);
      result = 'failed';
    }
    return res.status(RESEND_STATUS[result]).render('pages/resend-verification', { title: t(`auth.resend.${result}.title`), result });
  });

  // The link in the verification email. A bad, expired or used link gets one
  // generic message, so the page does not reveal which case it was.
  router.get('/verify-email', async (req, res) => {
    const ok = (await verifyEmailWithToken(pool, req.query.token)) !== null;
    res.status(ok ? 200 : 400).render('pages/verify-email', {
      title: t(ok ? 'auth.verifiedTitle' : 'auth.verifyFailedTitle'),
      ok,
    });
  });

  return router;
}

module.exports = { authRouter };
