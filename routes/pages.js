'use strict';

const express = require('express');
const { t } = require('../lib/strings');
const { excerpt, readingMinutes } = require('../lib/text');
const { deliveryUrl: coverUrl } = require('../lib/cloudinary');
const { listPublishedPosts, findPublishedPost } = require('../db/posts');
const { markPublic, pageLink, validId } = require('../lib/public');
const { listComments, postStats } = require('../db/community');
const { recordView } = require('../db/views');
const { viewerKey, countsAsView } = require('../lib/views');

// Public reading pages (Task 7): the home page with the latest published posts (T7.2 to T7.4) and the
// article page (T7.5). Nobody needs an account for these. They only ever read published posts.
function pagesRouter(pool, { appUrl, viewSalt = 'development' } = {}) {
  const router = express.Router();

  // The language filter (T7.4): only these two values are accepted; anything else shows every language.
  const filterOf = (value) => (value === 'en' || value === 'am' ? value : null);

  const listUrl = (lang, page) => pageLink('/', { lang }, page);

  router.get('/', async (req, res) => {
    const lang = filterOf(req.query.lang);
    const result = await listPublishedPosts(pool, req.query.page, lang);
    markPublic(res);
    res.render('pages/home', {
      title: t('home.title'),
      share: { description: t('site.description'), url: appUrl ? `${appUrl}/` : null },
      posts: result.posts,
      lang,
      page: result.page,
      filters: [
        { key: 'filter.all', href: listUrl(null, 1), current: lang === null },
        { key: 'filter.en', href: listUrl('en', 1), current: lang === 'en', lang: 'en' },
        { key: 'filter.am', href: listUrl('am', 1), current: lang === 'am', lang: 'am' },
      ],
      prevUrl: result.hasPrev ? listUrl(lang, result.page - 1) : null,
      nextUrl: result.hasNext ? listUrl(lang, result.page + 1) : null,
    });
  });

  // T7.5: one published post. A draft, an unpublished post, a post that does not exist and an id that
  // is not plain digits all give the same 404 page, so nobody can tell them apart.
  router.get('/posts/:id', async (req, res, next) => {
    if (!validId(req.params.id)) return next();
    const post = await findPublishedPost(pool, req.params.id);
    if (!post) return next();
    // T7.6: what a link preview shows. The description is plain text cut from the body; the image is
    // the cover at a size that suits previews (only when the post has one).
    const share = {
      type: 'article',
      description: excerpt(post.body) || t('site.description'),
      url: appUrl ? `${appUrl}/posts/${post.id}` : null,
      image: coverUrl(post.cover_url, 1280) || null,
      publishedTime: post.published_at instanceof Date ? post.published_at.toISOString() : null,
    };
    // T7.9: plain share links (no script, no dependency), only when the site address is known, because
    // a link needs the full address. Title and address are encoded for use inside a query string.
    const shareLinks = [];
    if (share.url) {
      const u = encodeURIComponent(share.url);
      const title = encodeURIComponent(post.title);
      shareLinks.push(
        { key: 'share.telegram', href: `https://t.me/share/url?url=${u}&text=${title}` },
        { key: 'share.whatsapp', href: `https://wa.me/?text=${encodeURIComponent(`${post.title} ${share.url}`)}` },
        { key: 'share.facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${u}` },
        { key: 'share.x', href: `https://twitter.com/intent/tweet?url=${u}&text=${title}` },
      );
    }
    // T11.3: count this view (once per reader per day). Never allowed to fail or slow the page much.
    if (countsAsView(req, post)) {
      await recordView(pool, post.id, viewerKey(req, viewSalt)).catch((err) => console.error('View count failed:', err.message));
    }
    // Comments and reactions (T9.2, T9.6, T10.3). One page of comments (?cpage=2) and the counts.
    const [stats, thread] = await Promise.all([
      postStats(pool, post.id, req.user ? req.user.id : null),
      listComments(pool, post.id, req.query.cpage),
    ]);
    const cLink = (n) => `/posts/${post.id}${n > 1 ? `?cpage=${n}` : ''}#comments`;
    const community = {
      stats,
      comments: thread.comments,
      prevUrl: thread.hasPrev ? cLink(thread.page - 1) : null,
      nextUrl: thread.hasNext ? cLink(thread.page + 1) : null,
      error: req.query.cerr === 'empty' || req.query.cerr === 'long' ? req.query.cerr : null,
      viewerId: req.user ? String(req.user.id) : null,
      verified: Boolean(req.user && req.user.email_verified_at),
      canModerate: Boolean(req.user && (req.user.role === 'moderator' || req.user.role === 'admin')),
    };
    markPublic(res);
    // A signed-in person's copy carries their forms and CSRF token: keep it out of shared caches.
    if (req.user) res.set('Cache-Control', 'private, no-cache');
    return res.render('pages/post', { title: post.title, share, post, minutes: readingMinutes(post.body), shareLinks, community });
  });

  return router;
}

module.exports = { pagesRouter };
