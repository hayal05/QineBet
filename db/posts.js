'use strict';

// Inserts a new post as a draft for `userId` and returns its id, or null when the
// category does not exist (the foreign key says so, so a category deleted between
// showing the form and saving it cannot cause a 500 or a post without a category).
// Values must already be cleaned and checked by validatePost. Any other database
// error is thrown. `status` is not a parameter: this function only makes drafts, and
// `published_at` stays empty (the posts_published_has_date CHECK allows that for drafts).
async function createDraft(pool, userId, { title, body, type, language, category_id: categoryId }) {
  try {
    const { rows } = await pool.query(
      `INSERT INTO posts (user_id, category_id, title, body, type, language, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'draft') RETURNING id`,
      [userId, categoryId, title, body, type, language]
    );
    return rows[0].id;
  } catch (err) {
    if (err.code === '23503' && err.constraint === 'posts_category_id_fkey') return null;
    throw err;
  }
}

// Publishes one of `userId`'s own drafts (T5.6) and says what happened, as one of:
//   'published'  the draft is now published and `published_at` is set to now
//   'already'    it was already published (nothing changes, the date stays)
//   'empty'      it is a draft with no text, so it was left alone
//   'not_found'  no post with that id belongs to this person (someone else's post
//                gives the same answer as one that does not exist)
// The UPDATE itself carries the rules (own post, still a draft, has text), so there is no
// read-then-write gap; the SELECT only runs afterwards to explain why nothing changed.
// `postId` must already be checked as digits that fit a bigint.
async function publishDraft(pool, userId, postId) {
  const { rows } = await pool.query(
    `UPDATE posts SET status = 'published', published_at = now(), updated_at = now()
     WHERE id = $1 AND user_id = $2 AND status = 'draft' AND btrim(body, E' \\n\\t') <> ''
     RETURNING id`,
    [postId, userId]
  );
  if (rows.length > 0) return 'published';
  const found = await pool.query('SELECT status FROM posts WHERE id = $1 AND user_id = $2', [postId, userId]);
  if (found.rows.length === 0) return 'not_found';
  return found.rows[0].status === 'published' ? 'already' : 'empty';
}

// Takes one of `userId`'s own published posts back to a draft (T5.9) and says what happened, as one of:
//   'unpublished'  it is now a draft and `published_at` is cleared (a draft has no date; publishing
//                  again sets a new one)
//   'already'      it was already a draft (nothing changes)
//   'not_found'    no post with that id belongs to this person (someone else's post gives the same
//                  answer as one that does not exist)
// Like publishDraft, the UPDATE itself carries the rules (own post, currently published), and the
// SELECT only runs afterwards to explain why nothing changed. The title, body and other fields are
// not touched. `postId` must already be checked as digits that fit a bigint.
async function unpublishPost(pool, userId, postId) {
  const { rows } = await pool.query(
    `UPDATE posts SET status = 'draft', published_at = NULL, updated_at = now()
     WHERE id = $1 AND user_id = $2 AND status = 'published'
     RETURNING id`,
    [postId, userId]
  );
  if (rows.length > 0) return 'unpublished';
  const found = await pool.query('SELECT status FROM posts WHERE id = $1 AND user_id = $2', [postId, userId]);
  return found.rows.length === 0 ? 'not_found' : 'already';
}

// The person's own posts for the "My posts" page (T5.7), newest first. Only their own rows are
// read (WHERE user_id), drafts and published together, and the body is not selected because the
// list never shows it. The limit keeps one page small; the posts_user_idx index serves the sort.
const MY_POSTS_LIMIT = 200;
async function listOwnPosts(pool, userId) {
  const { rows } = await pool.query(
    `SELECT id, title, type, language, status, published_at, updated_at
     FROM posts WHERE user_id = $1
     ORDER BY created_at DESC, id DESC LIMIT $2`,
    [userId, MY_POSTS_LIMIT]
  );
  return rows;
}

// The latest published posts for the public pages (T7.1, T7.4), newest first, one page at a time with
// plain page numbers (LIMIT/OFFSET; at this size nothing fancier is needed). Only rows with
// status = 'published' are ever returned, so drafts and unpublished posts stay private. The author's
// name comes from a join; the body and the email are not selected (cards show neither), and nothing
// from the request goes into the SQL text: the limit, offset and language are parameters.
// `language` is 'en' or 'am' to show only that language (T7.4); anything else means all languages.
// It asks for one row more than a page and drops it, so it can say whether a next page exists
// without a COUNT over the whole table. The order (published_at, then id) is the same as the
// posts_published_idx index, so the database reads rows already in order.
// Returns { posts, page, hasPrev, hasNext }; a page past the end gives an empty `posts`.
const PAGE_SIZE = 12;
const PUBLIC_LANGUAGES = ['en', 'am'];

// The one list query behind every public list (home, category page, author page). `condition` is a fixed
// SQL fragment written in this file (never from a request) that uses $3 for `value`, which is passed as a
// parameter. Published posts only, newest first, one row more than a page to know if a next page exists.
// Each row has the category's id and names so cards can link to it, and the author's id and name.
async function listPublished(pool, page, condition = '', value = null) {
  const n = parsePage(page);
  const params = [PAGE_SIZE + 1, (n - 1) * PAGE_SIZE];
  if (condition) params.push(value);
  const { rows } = await pool.query(
    `SELECT p.id, p.title, p.type, p.language, p.published_at, p.cover_url,
            p.user_id AS author_id, u.display_name AS author_name,
            p.category_id, c.name_en AS category_name_en, c.name_am AS category_name_am
     FROM posts p
     JOIN users u ON u.id = p.user_id
     JOIN categories c ON c.id = p.category_id
     WHERE p.status = 'published' ${condition}
     ORDER BY p.published_at DESC, p.id DESC
     LIMIT $1 OFFSET $2`,
    params
  );
  return { posts: rows.slice(0, PAGE_SIZE), page: n, hasPrev: n > 1, hasNext: rows.length > PAGE_SIZE };
}

async function listPublishedPosts(pool, page = 1, language = null) {
  return PUBLIC_LANGUAGES.includes(language)
    ? listPublished(pool, page, 'AND p.language = $3', language)
    : listPublished(pool, page);
}

// A category's published posts (T8.2). `categoryId` must already be checked as digits that fit a bigint.
// Uses posts_category_published_idx.
async function listPublishedByCategory(pool, categoryId, page = 1) {
  return listPublished(pool, page, 'AND p.category_id = $3', categoryId);
}

// One author's published posts (T8.3). `userId` must already be checked as digits that fit a bigint.
// Drafts and unpublished posts are never included, even for the author, because this is the public page.
async function listPublishedByAuthor(pool, userId, page = 1) {
  return listPublished(pool, page, 'AND p.user_id = $3', userId);
}

// One published post for its public page (T7.5), with the text, the author's name and the category
// names. Returns the row, or null when there is no such post, it is a draft, or it was unpublished
// (all three look the same to a visitor). `postId` must already be checked as digits that fit a
// bigint. The email and other private user fields are never selected.
async function findPublishedPost(pool, postId) {
  const { rows } = await pool.query(
    `SELECT p.id, p.title, p.body, p.type, p.language, p.published_at, p.cover_url,
            p.user_id AS author_id, u.display_name AS author_name,
            p.category_id, c.name_en AS category_name_en, c.name_am AS category_name_am
     FROM posts p
     JOIN users u ON u.id = p.user_id
     JOIN categories c ON c.id = p.category_id
     WHERE p.id = $1 AND p.status = 'published'`,
    [postId]
  );
  return rows[0] || null;
}

// A page number from the address (?page=3): 1 to 4 digits, no leading zero, else page 1. Anything else
// (text, 0, negative, a list from ?page=1&page=2, a huge number) quietly means the first page, and
// the four-digit cap keeps the OFFSET bounded.
function parsePage(value) {
  if (typeof value === 'number') value = String(value);
  return typeof value === 'string' && /^[1-9]\d{0,3}$/.test(value) ? Number(value) : 1;
}

// One of the person's own posts, with its body, to fill the edit form (T5.8a). Returns the row or
// null; someone else's post gives null, the same as one that does not exist. `postId` must already
// be checked as digits that fit a bigint.
async function findOwnPost(pool, userId, postId) {
  const { rows } = await pool.query(
    `SELECT id, title, body, type, language, category_id, status, published_at
     FROM posts WHERE id = $1 AND user_id = $2`,
    [postId, userId]
  );
  return rows[0] || null;
}

// Saves an edit to one of `userId`'s own posts (T5.8a) and says what happened, as one of:
//   'updated'       the fields were saved and `updated_at` is now
//   'not_found'     no post with that id belongs to this person
//   'bad_category'  the category does not exist (foreign key), nothing was changed
// `status` and `published_at` are not in the SET list, so editing never publishes, unpublishes or
// moves the publication date. Values must already be cleaned and checked by validatePost.
async function updatePost(pool, userId, postId, { title, body, type, language, category_id: categoryId }) {
  try {
    const { rows } = await pool.query(
      `UPDATE posts SET title = $3, body = $4, type = $5, language = $6, category_id = $7, updated_at = now()
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      [postId, userId, title, body, type, language, categoryId]
    );
    return rows.length > 0 ? 'updated' : 'not_found';
  } catch (err) {
    if (err.code === '23503' && err.constraint === 'posts_category_id_fkey') return 'bad_category';
    throw err;
  }
}

// Deletes one of `userId`'s own posts for good (T5.10a) and returns what happened:
//   { coverPublicId }  the post is gone (draft or published); `coverPublicId` is the id of its cover
//                      image, or null when it had none (T6.5 removes that image after the delete)
//   null               no post with that id belongs to this person (someone else's post gives the same
//                      answer as one that does not exist, and nothing is deleted)
// One DELETE carries the rule (own post), so there is no read-then-delete gap, and RETURNING hands back
// the image id from the row that was actually deleted. Deleting twice is harmless: the second call finds
// nothing and returns null. Nothing else references posts yet (comments and reactions, Tasks 9 and 10,
// will use ON DELETE CASCADE). `postId` must already be checked as digits that fit a bigint.
async function deletePost(pool, userId, postId) {
  const { rows } = await pool.query(
    'DELETE FROM posts WHERE id = $1 AND user_id = $2 RETURNING id, cover_public_id',
    [postId, userId]
  );
  return rows.length > 0 ? { coverPublicId: rows[0].cover_public_id || null } : null;
}

// Stores a cover image on one of `userId`'s own posts (T6.3) and returns { oldPublicId } (the id of the
// image it replaced, or null when there was none; T6.5 uses it to remove the old image), or null when
// no post with that id belongs to this person. One UPDATE carries the rule (own post); url and public
// id are always set together (posts_cover_both_or_none). `postId` must already be checked as digits.
async function setCover(pool, userId, postId, { url, publicId }) {
  const { rows } = await pool.query(
    `UPDATE posts p SET cover_url = $3, cover_public_id = $4, updated_at = now()
     FROM (SELECT cover_public_id FROM posts WHERE id = $1 AND user_id = $2) AS old
     WHERE p.id = $1 AND p.user_id = $2
     RETURNING old.cover_public_id AS old_public_id`,
    [postId, userId, url, publicId]
  );
  return rows.length > 0 ? { oldPublicId: rows[0].old_public_id } : null;
}

module.exports = { setCover, createDraft, publishDraft, unpublishPost, deletePost, listOwnPosts, findOwnPost, updatePost, listPublishedPosts, listPublishedByCategory, listPublishedByAuthor, findPublishedPost, parsePage, MY_POSTS_LIMIT, PAGE_SIZE, PUBLIC_LANGUAGES };
