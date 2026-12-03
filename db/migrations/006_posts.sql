-- Task 5.2: posts (poems, stories and essays).
-- No slugs (pages use the numeric id) and no stored counters: comment, reaction
-- and view counts come from COUNT queries on their own tables.
-- A post is a draft until it is published; published_at is set by the publish
-- action (T5.6) and the CHECK below makes a published post without a date impossible.
-- The cover is optional and is stored as the image URL and the Cloudinary public id
-- (Task 6); both or neither.

CREATE TABLE posts (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  category_id     bigint      NOT NULL REFERENCES categories (id) ON DELETE RESTRICT,
  title           text        NOT NULL,
  body            text        NOT NULL DEFAULT '',
  type            text        NOT NULL,
  language        text        NOT NULL,
  status          text        NOT NULL DEFAULT 'draft',
  cover_url       text,
  cover_public_id text,
  published_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT posts_title_length CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  CONSTRAINT posts_body_length CHECK (char_length(body) <= 100000),
  CONSTRAINT posts_type_valid CHECK (type IN ('poem', 'story', 'essay')),
  CONSTRAINT posts_language_valid CHECK (language IN ('am', 'en')),
  CONSTRAINT posts_status_valid CHECK (status IN ('draft', 'published')),
  CONSTRAINT posts_published_has_date CHECK (status = 'draft' OR published_at IS NOT NULL),
  CONSTRAINT posts_cover_both_or_none CHECK ((cover_url IS NULL) = (cover_public_id IS NULL))
);

-- "My posts" (T5.7) and the author page (T8.3).
CREATE INDEX posts_user_idx ON posts (user_id, created_at DESC);

-- Home page, language filter and article lists: newest published first.
CREATE INDEX posts_published_idx ON posts (published_at DESC, id DESC) WHERE status = 'published';

-- Category pages (T8.2).
CREATE INDEX posts_category_published_idx ON posts (category_id, published_at DESC, id DESC) WHERE status = 'published';
