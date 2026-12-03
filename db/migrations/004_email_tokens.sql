-- Task 3.8: one-time links sent by email (verify address, reset password).
-- Only a SHA-256 hash of the token is stored. A token is single-use (used_at)
-- and expires (expires_at). Deleting a user removes their tokens.

CREATE TABLE email_tokens (
  token_hash text        PRIMARY KEY,
  user_id    bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose    text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  CONSTRAINT email_tokens_purpose_valid CHECK (purpose IN ('verify_email', 'reset_password'))
);

-- Used when issuing a new token (older unused ones for the same user and purpose are removed).
CREATE INDEX email_tokens_user_purpose_idx ON email_tokens (user_id, purpose);
