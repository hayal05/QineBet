'use strict';

const express = require('express');
const { requireVerified } = require('../lib/guards');
const { cleanText } = require('../lib/text');
const { validId } = require('../lib/public');
const { userLimiter } = require('../lib/rate-limit');
const { createComment, deleteComment, toggleReaction, MAX_COMMENT } = require('../db/community');

// Comments (T9.3, T9.4, T9.5) and reactions (T10.2). The article page shows them (routes/pages.js).
// Every route here must use requireVerified and be listed in WRITE_ROUTES in tests/write-routes.test.js.
function communityRouter(pool) {
  const router = express.Router();
  const commentLimit = userLimiter({ limit: 10 });
  const reactLimit = userLimiter({ limit: 30 });
  const deleteLimit = userLimiter({ limit: 30 });

  // An id that is not digits, or a post that is not published, gives the normal 404 page.
  const notFound = (req, res, next) => next();

  router.post('/posts/:id/comments', requireVerified, commentLimit, async (req, res, next) => {
    if (!validId(req.params.id)) return notFound(req, res, next);
    const body = cleanText(req.body.body);
    const back = `/posts/${req.params.id}`;
    if (!body) return res.redirect(303, `${back}?cerr=empty#comment-form`);
    if ([...body].length > MAX_COMMENT) return res.redirect(303, `${back}?cerr=long#comment-form`);
    const id = await createComment(pool, req.user.id, req.params.id, body);
    if (!id) return notFound(req, res, next);
    return res.redirect(303, `${back}#comment-${id}`);
  });

  router.post('/comments/:id/delete', requireVerified, deleteLimit, async (req, res, next) => {
    if (!validId(req.params.id)) return notFound(req, res, next);
    const postId = await deleteComment(pool, req.user, req.params.id);
    if (!postId) return notFound(req, res, next);
    return res.redirect(303, `/posts/${postId}#comments`);
  });

  router.post('/posts/:id/react', requireVerified, reactLimit, async (req, res, next) => {
    if (!validId(req.params.id)) return notFound(req, res, next);
    const state = await toggleReaction(pool, req.user.id, req.params.id);
    if (state === null) return notFound(req, res, next);
    return res.redirect(303, `/posts/${req.params.id}#reactions`);
  });

  return router;
}

module.exports = { communityRouter };
