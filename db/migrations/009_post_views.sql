-- Task 11.1: views of published posts, counted once per reader per day.
-- viewer_key is a keyed hash of address and browser, never the address itself.
-- The primary key makes a second view by the same reader on the same (UTC) day impossible,
-- so deduplication needs no read-then-write and cannot race.

CREATE TABLE post_views (
  post_id    bigint      NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  viewer_key text        NOT NULL,
  viewed_on  date        NOT NULL DEFAULT ((now() AT TIME ZONE 'utc')::date),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, viewer_key, viewed_on)
);
