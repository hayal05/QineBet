'use strict';

// Records one view of a post for a viewer key (lib/views.js). Returns true when it was a new view
// today, false when this reader already counted today. `postId` must be a published post's id.
async function recordView(pool, postId, viewerKey) {
  const { rows } = await pool.query(
    `INSERT INTO post_views (post_id, viewer_key) VALUES ($1, $2)
     ON CONFLICT DO NOTHING
     RETURNING post_id`,
    [postId, viewerKey]
  );
  return Boolean(rows[0]);
}

module.exports = { recordView };
