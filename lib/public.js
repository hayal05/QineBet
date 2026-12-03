'use strict';

// Shared by the public reading pages (home, article, categories, authors).

// What every public page sends (T7.7): the same for every visitor except the sign-in state in the
// navigation, which comes from the session cookie, so `Vary: Cookie` makes a shared cache or the browser
// keep separate copies for signed-in and signed-out people. A minute is short enough that a new,
// unpublished or deleted post shows up almost at once, and long enough to absorb a burst of readers.
// These pages set no cookie themselves (no forms), so nothing private can be cached with them. Call it
// only when a page is really shown, so a 404 is never cached. It also clears `noindex`, which authRouter
// sets for every request that reaches the routers after it: public pages are meant to be found.
function markPublic(res) {
  res.set('Cache-Control', 'public, max-age=60');
  res.vary('Cookie');
  res.locals.noindex = false;
}

// Address of one page of a list, keeping the other query values (for example the language). Page 1 has
// no page number. Empty values are left out. Everything is encoded.
function pageLink(path, params, page) {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) if (value) q.set(key, value);
  if (page > 1) q.set('page', String(page));
  const qs = q.toString();
  return qs ? `${path}?${qs}` : path;
}

// A numeric id from the address: plain digits, no leading zero, small enough for a bigint.
const validId = (id) => typeof id === 'string' && /^[1-9]\d{0,14}$/.test(id);

module.exports = { markPublic, pageLink, validId };
