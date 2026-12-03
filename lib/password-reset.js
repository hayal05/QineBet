'use strict';

const { t } = require('./strings');
const { PURPOSES, createEmailToken } = require('./tokens');
const { findUserForReset } = require('../db/users');

// Where the emailed link points. The page that handles it arrives in T4.2.
const RESET_PATH = '/reset-password';

// Creates a reset token for the user (older unused ones stop working) and
// emails the link. The link expires in one hour (lib/tokens.js). Throws if the
// email cannot be sent; the link is never logged here.
async function sendPasswordResetEmail({ pool, mailer, appUrl }, user) {
  if (!mailer) throw new Error('No mailer configured');
  if (!appUrl) throw new Error('Email links need APP_URL to be set');

  const { token } = await createEmailToken(pool, user.id, PURPOSES.RESET_PASSWORD);
  const link = `${appUrl}${RESET_PATH}?token=${token}`;
  const text = [
    `${t('email.verifyGreeting')} ${user.display_name},`,
    '',
    t('email.resetIntro'),
    link,
    '',
    t('email.resetExpiry'),
    t('email.resetIgnore'),
  ].join('\n');

  return mailer.send({ to: user.email, toName: user.display_name, subject: t('email.resetSubject'), text });
}

// For the forgot-password form. Looks the email up and sends a reset link if an
// account exists. Resolves to true when an email was sent, false when there is
// no such account. Throws if sending fails. The route must show the same page
// in every case, so the response never reveals which emails have accounts.
async function requestPasswordReset(ctx, email) {
  const user = await findUserForReset(ctx.pool, email);
  if (!user) return false;
  await sendPasswordResetEmail(ctx, user);
  return true;
}

module.exports = { sendPasswordResetEmail, requestPasswordReset, RESET_PATH };
