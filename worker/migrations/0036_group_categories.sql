CREATE TABLE group_categories (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  category_key TEXT NOT NULL,
  path TEXT NOT NULL,
  archived INTEGER NOT NULL CHECK (archived IN (0, 1)),
  PRIMARY KEY (group_id, category_key)
);
