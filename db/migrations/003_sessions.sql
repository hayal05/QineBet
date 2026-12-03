-- Task 3.3: login sessions.
-- Only a SHA-256 hash of the cookie token is stored, so a leaked database
-- cannot be used to log in. Deleting a user removes their sessions.

CREATE TABLE sessions (
  token_hash text        PRIMARY KEY,
  user_id    bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

-- Needed to end all of one user's sessions (password reset, T4.2).
CREATE INDEX sessions_user_id_idx ON sessions (user_id);
