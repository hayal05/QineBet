'use strict';

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10000;

function oneLine(value, name) {
  if (typeof value !== 'string' || value.trim() === '' || /[\r\n]/.test(value)) {
    throw new Error(`Email ${name} must be a single line of text`);
  }
  return value.trim();
}

// Returns { send }. `send({ to, toName, subject, text, html })` resolves to
//   { sent: true, messageId }   after Brevo accepted the email, or
//   { sent: false, logged: true } when no API key is set outside production
//                                  (the whole email is printed, including links).
// It throws if Brevo refuses or cannot be reached, and in production when no
// API key is set (so a link is never written to a production log).
// The API key and sender come from config; neither is ever logged.
function createMailer(config, fetchImpl = fetch, log = console.log) {
  async function send({ to, toName, subject, text, html }) {
    const recipient = oneLine(to, 'recipient');
    const title = oneLine(subject, 'subject');
    if (typeof text !== 'string' || text === '') throw new Error('Email text is required');

    if (!config.brevoApiKey) {
      if (config.isProduction) throw new Error('Email is not configured (BREVO_API_KEY is not set)');
      log(`--- Email not sent (no BREVO_API_KEY) ---\nTo: ${recipient}\nSubject: ${title}\n\n${text}\n--- end of email ---`);
      return { sent: false, logged: true };
    }

    const body = {
      sender: { email: config.brevoSenderEmail, name: config.brevoSenderName },
      to: [toName ? { email: recipient, name: oneLine(toName, 'recipient name') } : { email: recipient }],
      subject: title,
      textContent: text,
    };
    if (html) body.htmlContent = html;

    let res;
    try {
      res = await fetchImpl(BREVO_URL, {
        method: 'POST',
        headers: { 'api-key': config.brevoApiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new Error(`Could not reach Brevo: ${err.name === 'TimeoutError' ? 'timed out' : err.message}`);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = typeof data.message === 'string' ? `: ${data.message.slice(0, 200)}` : '';
      throw new Error(`Brevo refused the email (HTTP ${res.status}${detail})`);
    }
    return { sent: true, messageId: data.messageId || null };
  }

  return { send };
}

module.exports = { createMailer, BREVO_URL };
