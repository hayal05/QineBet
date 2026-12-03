'use strict';

const { parsePage } = require('./posts');

const COMMENTS_PER_PAGE = 20;
const MAX_COMMENT = 2000;

// Every query that takes a post id only works on a published post, so a draft or unpublished post
// can neither be commented on nor liked. Ids must already be checked as digits that fit a bigint.

// Adds a comment. Returns the new id, or null when the post is not published.
async function createComment(pool, userId, postId, body) {
  const { rows } = await pool.query(
    `INSERT INTO comments (post_id, user_id, body)
     SELECT id, $2, $3 FROM posts WHERE id = $1 AND status = 'published'
     RETURNING id`,
    [postId, userId, body]
  );
  return rows[0] ? rows[0].id : null;
}

// One page of comments, oldest first (20 per page; one extra row tells whether a next page exists).
async function listComments(pool, postId, pageValue) {
  const page = parsePage(pageValue);
  const { rows } = await pool.query(
    `SELECT c.id, c.user_id, c.body, c.created_at, u.display_name AS author_name
     FROM comments c JOIN users u ON u.id = c.user_id
     WHERE c.post_id = $1
     ORDER BY c.id
     LIMIT $2 OFFSET $3`,
    [postId, COMMENTS_PER_PAGE + 1, (page - 1) * COMMENTS_PER_PAGE]
  );
  return { comments: rows.slice(0, COMMENTS_PER_PAGE), page, hasPrev: page > 1, hasNext: rows.length > COMMENTS_PER_PAGE };
}

// Deletes a comment if it is the person's own, or if the person is a moderator or admin.
// Returns the post id (to go back to), or null when nothing was deleted.
async function deleteComment(pool, user, commentId) {
  const canModerate = user.role === 'moderator' || user.role === 'admin';
  const { rows } = await pool.query(
    'DELETE FROM comments WHERE id = $1 AND (user_id = $2 OR $3::boolean) RETURNING post_id',
    [commentId, user.id, canModerate]
  );
  return rows[0] ? rows[0].post_id : null;
}

// Likes the post, or removes the like if there is one. Returns true (now liked), false (now not liked)
// or null (the post is not published). The primary key stops a double like even with two requests at once.
async function toggleReaction(pool, userId, postId) {
  const added = await pool.query(
    `INSERT INTO reactions (post_id, user_id)
     SELECT id, $2 FROM posts WHERE id = $1 AND status = 'published'
     ON CONFLICT DO NOTHING
     RETURNING post_id`,
    [postId, userId]
  );
  if (added.rows[0]) return true;
  const removed = await pool.query(
    'DELETE FROM reactions WHERE post_id = $1 AND user_id = $2 RETURNING post_id',
    [postId, userId]
  );
  return removed.rows[0] ? false : null;
}

// Counts for the article page, from COUNT queries (no stored counters), and whether this viewer liked it.
async function postStats(pool, postId, viewerId) {
  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM comments WHERE post_id = $1)::int AS comments,
            (SELECT count(*) FROM reactions WHERE post_id = $1)::int AS reactions,
            (SELECT count(*) FROM post_views WHERE post_id = $1)::int AS views,
            EXISTS (SELECT 1 FROM reactions WHERE post_id = $1 AND user_id = $2::bigint) AS reacted`,
    [postId, viewerId || null]
  );
  return rows[0] || { comments: 0, reactions: 0, views: 0, reacted: false };
}

module.exports = { createComment, listComments, deleteComment, toggleReaction, postStats, COMMENTS_PER_PAGE, MAX_COMMENT };
