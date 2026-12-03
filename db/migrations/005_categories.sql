-- Task 5.1: categories (themes a post can belong to).
-- The post type (poem, story, essay) is a separate column on posts (T5.2), so
-- categories are subjects. Each has an English and an Amharic name; the page
-- shows the one that matches the interface language. sort_order sets the order
-- of lists. No slugs: pages use the numeric id.

CREATE TABLE categories (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name_en    text    NOT NULL,
  name_am    text    NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT categories_name_en_length CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 60),
  CONSTRAINT categories_name_am_length CHECK (char_length(btrim(name_am)) BETWEEN 1 AND 60)
);

CREATE UNIQUE INDEX categories_name_en_lower_key ON categories (lower(name_en));
CREATE UNIQUE INDEX categories_name_am_key ON categories (name_am);

-- Starting set. Change names or add rows with a new migration, never by editing this one.
INSERT INTO categories (name_en, name_am, sort_order) VALUES
  ('Love',            'ፍቅር',    10),
  ('Family',          'ቤተሰብ',   20),
  ('Life',            'ሕይወት',   30),
  ('Memories',        'ትዝታ',    40),
  ('Society',         'ማኅበረሰብ', 50),
  ('History',         'ታሪክ',    60),
  ('Culture',         'ባህል',    70),
  ('Faith',           'እምነት',   80),
  ('Nature',          'ተፈጥሮ',   90),
  ('Humor',           'ቀልድ',    100);
