'use strict';

const crypto = require('node:crypto');

// T11.2: requests that are not a person reading. Crawlers, link-preview fetchers, uptime monitors,
// command-line tools and headless browsers; an empty browser name counts as a bot too.
const BOT_PATTERN = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|curl|wget|python|java\/|go-http|headless|phantom|monitor|uptime|pingdom|lighthouse/i;

function isBot(userAgent) {
  return typeof userAgent !== 'string' || userAgent.trim() === '' || BOT_PATTERN.test(userAgent);
}

// The reader's key: a keyed hash of address and browser. The key (salt) is secret, so the stored value
// cannot be turned back into an address by trying every address. No cookie is used.
function viewerKey(req, salt) {
  const ua = String(req.headers['user-agent'] || '');
  return crypto.createHmac('sha256', String(salt)).update(`${req.ip}|${ua}`).digest('hex').slice(0, 32);
}

// A view counts when a person opens the page: a plain GET (not a prefetch), not a bot, and not the
// author looking at their own post.
function countsAsView(req, post) {
  if (req.method !== 'GET') return false;
  if (isBot(req.headers['user-agent'])) return false;
  const purpose = `${req.headers.purpose || ''} ${req.headers['sec-purpose'] || ''}`;
  if (/prefetch|prerender/i.test(purpose)) return false;
  if (req.user && String(req.user.id) === String(post.author_id)) return false;
  return true;
}

module.exports = { isBot, viewerKey, countsAsView };
