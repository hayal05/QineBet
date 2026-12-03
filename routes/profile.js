'use strict';

const express = require('express');
const { t } = require('../lib/strings');
const { findPublicProfile } = require('../db/users');
const { listPublishedByAuthor } = require('../db/posts');
const { markPublic, pageLink } = require('../lib/public');

// "June 2026" style, in UTC so the month never depends on the server's time zone.
const monthYear = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// Public profile page: /users/:id (numeric id only, like posts). Shows name, bio
// and join month, never the email. The edit form is in routes/auth.js (T4.4), the initial
// letter avatar in T4.5, and the person's published works (T8.3, below).
function profileRouter(pool) {
  const router = express.Router();

  router.get('/users/:id', async (req, res, next) => {
    const profile = await findPublicProfile(pool, req.params.id);
    if (!profile) return next(); // falls through to the styled 404
    // T8.3: the author page also lists their published writing, newest first, in pages of 12. Only published
    // posts, so drafts stay private even on the author's own page (My posts shows those).
    const works = await listPublishedByAuthor(pool, profile.id, req.query.page);
    // Public like the other reading pages: cached for a minute, varies by cookie (the owner sees extra
    // links), and open to search engines.
    markPublic(res);
    const path = `/users/${profile.id}`;
    const isOwn = Boolean(req.user) && String(req.user.id) === String(profile.id);
    return res.render('pages/profile', {
      title: profile.display_name,
      profile,
      memberSince: monthYear.format(new Date(profile.created_at)),
      isOwn,
      posts: works.posts,
      page: works.page,
      prevUrl: works.hasPrev ? pageLink(path, {}, works.page - 1) : null,
      nextUrl: works.hasNext ? pageLink(path, {}, works.page + 1) : null,
      canEdit: isOwn && Boolean(req.user.email_verified_at),
    });
  });

  return router;
}

module.exports = { profileRouter };
