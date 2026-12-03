-- Task 3.1: users.
-- Emails are compared case-insensitively (unique index on lower(email)).
-- The app should still trim and lowercase before inserting.
-- Avatar columns arrive with Task 6.6, sessions with T3.3, email tokens with T3.8.

CREATE TABLE users (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email             text        NOT NULL,
  password_hash     text        NOT NULL,
  display_name      text        NOT NULL,
  bio               text        NOT NULL DEFAULT '',
  email_verified_at timestamptz,
  role              text        NOT NULL DEFAULT 'member',
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_length CHECK (char_length(email) BETWEEN 3 AND 254),
  CONSTRAINT users_display_name_length CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 60),
  CONSTRAINT users_bio_length CHECK (char_length(bio) <= 500),
  CONSTRAINT users_role_valid CHECK (role IN ('member', 'moderator', 'admin'))
);

CREATE UNIQUE INDEX users_email_lower_key ON users (lower(email));
