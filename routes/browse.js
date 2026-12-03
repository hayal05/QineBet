'use strict';

const express = require('express');
const { t } = require('../lib/strings');
const { markPublic, pageLink, validId } = require('../lib/public');
const { listCategoriesWithCounts, findCategory } = require('../db/categories');
const { listPublishedByCategory } = require('../db/posts');

// Browsing by category (Task 8): the list of categories (T8.1) and one category's published posts (T8.2).
// Open to everyone. Author pages are in routes/profile.js (T8.3).
function browseRouter(pool, { appUrl } = {}) {
  const router = express.Router();

  router.get('/categories', async (req, res) => {
    const categories = await listCategoriesWithCounts(pool);
    markPublic(res);
    res.render('pages/categories', {
      title: t('categories.title'),
      share: { description: t('categories.description'), url: appUrl ? `${appUrl}/categories` : null },
      categories,
    });
  });

  // A category that does not exist and an id that is not plain digits give the same 404 page.
  router.get('/categories/:id', async (req, res, next) => {
    if (!validId(req.params.id)) return next();
    const category = await findCategory(pool, req.params.id);
    if (!category) return next();
    const result = await listPublishedByCategory(pool, category.id, req.query.page);
    markPublic(res);
    const path = `/categories/${category.id}`;
    return res.render('pages/category', {
      title: category.name_en,
      share: { description: `${category.name_en} (${category.name_am}): ${t('categories.description')}`, url: appUrl ? `${appUrl}${path}` : null },
      category,
      posts: result.posts,
      page: result.page,
      prevUrl: result.hasPrev ? pageLink(path, {}, result.page - 1) : null,
      nextUrl: result.hasNext ? pageLink(path, {}, result.page + 1) : null,
    });
  });

  return router;
}

module.exports = { browseRouter };
