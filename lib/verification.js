'use strict';

const { t } = require('./strings');
const { PURPOSES, createEmailToken } = require('./tokens');

// Where the emailed link points. The route that handles it arrives in T3.11.
const VERIFY_PATH = '/verify-email';

// Creates a fresh verification token for the user (older unused ones stop
// working) and emails the link. Used at registration and by resend (T3.12).
// Throws if the link cannot be built or the email cannot be sent; callers decide
// whether that matters. The link is never logged here (lib/email.js does that
// only in development).
async function sendVerificationEmail({ pool, mailer, appUrl }, user) {
  if (!mailer) throw new Error('No mailer configured');
  if (!appUrl) throw new Error('Email links need APP_URL to be set');

  const { token } = await createEmailToken(pool, user.id, PURPOSES.VERIFY_EMAIL);
  const link = `${appUrl}${VERIFY_PATH}?token=${token}`;
  const text = [
    `${t('email.verifyGreeting')} ${user.displayName},`,
    '',
    t('email.verifyIntro'),
    link,
    '',
    t('email.verifyExpiry'),
    t('email.verifyIgnore'),
  ].join('\n');

  return mailer.send({ to: user.email, toName: user.displayName, subject: t('email.verifySubject'), text });
}

// One resend per person per minute, on top of the per-IP limit on the route.
// This protects the daily sending allowance of the email plan.
const RESEND_COOLDOWN_MS = 60 * 1000;

// For the "send me another link" button. `user` is { id, email, displayName, verified }.
// Resolves to 'already_verified' (nothing sent), 'too_soon' (a link was issued
// less than a minute ago, nothing sent) or 'sent'. Throws if sending fails.
async function resendVerificationEmail(ctx, user, now = Date.now()) {
  if (user.verified) return 'already_verified';
  const { rows } = await ctx.pool.query(
    'SELECT 1 FROM email_tokens WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL AND created_at > $3 LIMIT 1',
    [user.id, PURPOSES.VERIFY_EMAIL, new Date(now - RESEND_COOLDOWN_MS)]
  );
  if (rows.length) return 'too_soon';
  await sendVerificationEmail(ctx, user);
  return 'sent';
}

module.exports = { sendVerificationEmail, resendVerificationEmail, VERIFY_PATH, RESEND_COOLDOWN_MS };
