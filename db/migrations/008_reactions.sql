-- Task 10.1: one reaction (a like) per person per post.
-- The primary key makes a duplicate impossible, whatever the application does.

CREATE TABLE reactions (
  post_id    bigint      NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  user_id    bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

CREATE INDEX reactions_user_id_idx ON reactions (user_id);
