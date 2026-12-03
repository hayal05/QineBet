'use strict';

const express = require('express');
const { t } = require('../lib/strings');
const { requireVerified } = require('../lib/guards');
const { userLimiter } = require('../lib/rate-limit');
const { listCategories } = require('../db/categories');
const { createDraft, publishDraft, unpublishPost, deletePost, listOwnPosts, findOwnPost, updatePost, setCover } = require('../db/posts');
const { UPLOAD_ERROR_KEYS } = require('../lib/upload');
const { MAX_TITLE, MAX_POST_BODY, POST_TYPES, POST_LANGUAGES, validatePost } = require('../lib/validate');

// Posts show the day as "3 December 2026" (day first, so it is never read as month first), in UTC so the day
// never depends on the server's time zone.
const dayMonthYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// The write form (T5.4), saving a new post as a draft (T5.5), publishing a draft (T5.6), the
// "My posts" list (T5.7), editing a post (T5.8b, T5.8c), unpublishing (T5.9) and deleting (T5.10).
// Every write route here
// must use requireVerified and be listed in WRITE_ROUTES in tests/write-routes.test.js.
function writeRouter(pool, { cloudinary, writeLimit = 120 } = {}) {
  const router = express.Router();
  // T12.2: a generous per-person cap on saving, publishing, editing and deleting (120 a minute): it stops
  // a script, not a person. It runs after requireVerified, so only confirmed people are counted.
  const writeLimiter = userLimiter({ limit: writeLimit });
  const limits = { title: MAX_TITLE, body: MAX_POST_BODY };
  const coverEnabled = Boolean(cloudinary && cloudinary.configured);

  // Removes an image from Cloudinary (T6.5) after the database no longer points at it. Best effort and
  // never awaited by the caller: a slow or failing Cloudinary must not delay or fail the person's save or
  // delete. A failure only leaves an unused image behind; the reason is logged, never any key.
  const removeImage = (publicId) => {
    if (!publicId || !coverEnabled) return;
    const failed = (err) => console.error('Cover removal failed:', err.message);
    try { Promise.resolve(cloudinary.remove(publicId)).catch(failed); } catch (err) { failed(err); }
  };

  // Cover image (T6.3). Runs only after the post's text was saved, so a refused or failed image never
  // loses the text and nothing is uploaded for a form that has errors. Returns true when there was no
  // file or it is stored; false when the upload failed (the reason is logged, never the file or any key).
  const storeCover = async (req, postId) => {
    if (!req.file) return true;
    let uploadedId = null; // set once Cloudinary has the image, so a later database failure can clean it up
    try {
      if (!coverEnabled) throw new Error('Image upload is not configured');
      const { url, publicId } = await cloudinary.upload({ buffer: req.file.buffer, mimetype: req.file.mimetype });
      uploadedId = publicId;
      const stored = await setCover(pool, req.user.id, postId, { url, publicId });
      uploadedId = null; // the database has handled it from here
      // The new image is stored, so the one it replaced is no longer used (T6.5). If no post of this
      // person matched (`stored` is null) the image just uploaded is the unused one.
      if (!stored) removeImage(publicId);
      else if (stored.oldPublicId !== publicId) removeImage(stored.oldPublicId);
      return true;
    } catch (err) {
      console.error('Cover upload failed:', err.message);
      removeImage(uploadedId); // uploaded but never stored: nothing points at it
      return false;
    }
  };

  // A post that is not yours looks the same as one that does not exist, and so does an id that is
  // not digits that fit a bigint.
  const validId = (id) => /^[1-9]\d{0,14}$/.test(id);
  const notFound = (res) => {
    res.set('Cache-Control', 'no-store');
    return res.status(404).render('pages/404', { title: t('error.notFoundTitle'), noindex: true });
  };

  // `values` and `errors` re-show the form with what was typed.
  // `edit` is { id } when the form edits an existing post (T5.8b): it changes the heading, the
  // form's address and the button text. The fields and error slots are the same as for a new post.
  const writePage = async (res, status, values = {}, errors = {}, edit = null) => {
    const categories = await listCategories(pool);
    res.set('Cache-Control', 'no-store');
    res.status(status).render('pages/write', {
      title: t(edit ? 'write.editTitle' : 'write.title'), noindex: true, limits, coverEnabled, isEdit: Boolean(edit), types: POST_TYPES, languages: POST_LANGUAGES, categories, values, errors,
      heading: t(edit ? 'write.editTitle' : 'write.title'),
      intro: t(edit ? 'write.editIntro' : 'write.intro'),
      action: edit ? `/posts/${edit.id}/edit` : '/write',
      submitLabel: t(edit ? 'form.saveChanges' : 'form.saveDraft'),
    });
  };

  // Preserve the requested destination when a visitor taps Write while signed out.
  // The login route accepts only the fixed local destination /write (no open redirect).
  router.get('/write', (req, res) => {
    if (!req.user) return res.redirect(303, '/login?returnTo=%2Fwrite');
    if (!req.user.email_verified_at) {
      res.set('Cache-Control', 'no-store');
      return res.status(403).render('pages/verify-required', { title: t('error.verifyRequiredTitle'), noindex: true });
    }
    return writePage(res, 200, { type: 'story', language: 'en' });
  });

  // The author is always req.user: no user id, status or date is read from the request.
  // The new post is always a draft (publishing is T5.6).
  router.post('/write', requireVerified, writeLimiter, async (req, res) => {
    const { values, errors } = validatePost(req.body);
    if (req.uploadError) errors.cover = UPLOAD_ERROR_KEYS[req.uploadError];
    if (Object.keys(errors).length > 0) return writePage(res, 400, values, errors);
    const id = await createDraft(pool, req.user.id, values);
    if (id === null) return writePage(res, 400, values, { category_id: 'form.errorPostCategory' });
    // The draft exists now. If only the image failed, show the edit form of that draft, so the person
    // can pick the file again without typing anything twice.
    if (!(await storeCover(req, id))) return writePage(res, 502, values, { cover: 'form.errorCoverSavedDraft' }, { id });
    // The new draft is at the top of My posts (T5.7), which is where people land.
    return res.redirect(303, '/write/posts');
  });

  // Publishing (T5.6). The post id comes from the address and is only ever used together with
  // req.user.id, so nobody can publish someone else's post; a post that is not yours looks the
  // same as one that does not exist. The date is set by the database, never read from the request.
  router.post('/posts/:id/publish', requireVerified, writeLimiter, async (req, res) => {
    if (!validId(req.params.id)) return notFound(res);
    const result = await publishDraft(pool, req.user.id, req.params.id);
    if (result === 'not_found') return notFound(res);
    if (result === 'empty') {
      res.set('Cache-Control', 'no-store');
      return res.status(400).render('pages/notice', {
        title: t('write.publishEmptyTitle'), noindex: true,
        heading: t('write.publishEmptyTitle'), message: t('write.publishEmptyBody'),
        link: { href: '/write/posts', label: t('myPosts.link') },
      });
    }
    // 'published' and 'already' end the same way, so pressing the button twice is harmless.
    // People land on My posts (T5.7), where the post now shows as published.
    return res.redirect(303, '/write/posts');
  });

  // Unpublishing (T5.9): a published post goes back to a draft, so readers no longer see it. Same
  // rules as publishing: the id is only used together with req.user.id, and someone else's post
  // looks like one that does not exist. Pressing the button twice is harmless.
  router.post('/posts/:id/unpublish', requireVerified, writeLimiter, async (req, res) => {
    if (!validId(req.params.id)) return notFound(res);
    const result = await unpublishPost(pool, req.user.id, req.params.id);
    if (result === 'not_found') return notFound(res);
    // 'unpublished' and 'already' end the same way: the post shows as a draft on My posts.
    return res.redirect(303, '/write/posts');
  });

  // The edit page (T5.8b): the write form filled in with one of the person's own posts. The post
  // id comes from the address and is only ever used together with req.user.id, so someone else's
  // post looks the same as one that does not exist. A GET, so it is not in WRITE_ROUTES.
  router.get('/posts/:id/edit', requireVerified, async (req, res) => {
    if (!validId(req.params.id)) return notFound(res);
    const post = await findOwnPost(pool, req.user.id, req.params.id);
    if (!post) return notFound(res);
    const { title, body, type, language, category_id: categoryId } = post;
    return writePage(res, 200, { title, body, type, language, category_id: categoryId }, {}, { id: post.id });
  });

  // Saving an edit (T5.8c). Same checks as a new post. The post id is only ever used together with
  // req.user.id (inside updatePost's WHERE), so nobody can change someone else's post. Only the five
  // form fields are saved: status and the publication date are neither read from the request nor
  // touched by updatePost, so editing never publishes, unpublishes or moves the date.
  router.post('/posts/:id/edit', requireVerified, writeLimiter, async (req, res) => {
    if (!validId(req.params.id)) return notFound(res);
    const edit = { id: req.params.id };
    const { values, errors } = validatePost(req.body);
    if (req.uploadError) errors.cover = UPLOAD_ERROR_KEYS[req.uploadError];
    if (Object.keys(errors).length > 0) return writePage(res, 400, values, errors, edit);
    const result = await updatePost(pool, req.user.id, req.params.id, values);
    if (result === 'not_found') return notFound(res);
    if (result === 'bad_category') return writePage(res, 400, values, { category_id: 'form.errorPostCategory' }, edit);
    if (!(await storeCover(req, req.params.id))) return writePage(res, 502, values, { cover: 'form.errorCoverSavedEdit' }, edit);
    return res.redirect(303, '/write/posts');
  });

  // Deleting (T5.10). Two steps so nothing is deleted by one click: a GET shows a confirmation page
  // (read-only, so it is not in WRITE_ROUTES), and only the POST from that page deletes. The id is
  // only ever used together with req.user.id, so someone else's post looks like one that does not
  // exist. Deleting is permanent; a second press finds nothing and shows the same 404 page.
  router.get('/posts/:id/delete', requireVerified, async (req, res) => {
    if (!validId(req.params.id)) return notFound(res);
    const post = await findOwnPost(pool, req.user.id, req.params.id);
    if (!post) return notFound(res);
    res.set('Cache-Control', 'no-store');
    return res.render('pages/delete-post', { title: t('write.deleteTitle'), noindex: true, post });
  });

  router.post('/posts/:id/delete', requireVerified, writeLimiter, async (req, res) => {
    if (!validId(req.params.id)) return notFound(res);
    const result = await deletePost(pool, req.user.id, req.params.id);
    if (!result) return notFound(res);
    // The row is gone, so its image is no longer used (T6.5). Removed in the background.
    removeImage(result.coverPublicId);
    return res.redirect(303, '/write/posts');
  });

  // My posts (T5.7): the signed-in person's own drafts and published posts, newest first. The
  // list is read with req.user.id only, so nobody sees another person's drafts. Read-only (a GET),
  // so it is not in WRITE_ROUTES, but it has the same guard as the rest of /write.
  router.get('/write/posts', requireVerified, async (req, res) => {
    const posts = await listOwnPosts(pool, req.user.id);
    res.set('Cache-Control', 'no-store');
    res.render('pages/my-posts', {
      title: t('myPosts.title'), noindex: true, posts,
      formatDate: (d) => dayMonthYear.format(new Date(d)),
    });
  });

  return router;
}

module.exports = { writeRouter };
