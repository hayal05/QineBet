'use strict';

// All categories in display order, for the write form (T5.4). About ten rows, so no paging.
async function listCategories(pool) {
  const { rows } = await pool.query('SELECT id, name_en, name_am FROM categories ORDER BY sort_order, id');
  return rows;
}

// All categories with how many published posts each has, for the categories page (T8.1). One query; the
// count comes from COUNT (no stored counter) and only counts published posts. A category with no posts
// has 0. `post_count` is a number.
async function listCategoriesWithCounts(pool) {
  const { rows } = await pool.query(
    `SELECT c.id, c.name_en, c.name_am, count(p.id) AS post_count
     FROM categories c
     LEFT JOIN posts p ON p.category_id = c.id AND p.status = 'published'
     GROUP BY c.id
     ORDER BY c.sort_order, c.id`
  );
  return rows.map((r) => ({ ...r, post_count: Number(r.post_count) }));
}

// One category for its page (T8.2), or null. `id` must already be checked as digits that fit a bigint.
async function findCategory(pool, id) {
  const { rows } = await pool.query('SELECT id, name_en, name_am FROM categories WHERE id = $1', [id]);
  return rows[0] || null;
}

module.exports = { listCategories, listCategoriesWithCounts, findCategory };
