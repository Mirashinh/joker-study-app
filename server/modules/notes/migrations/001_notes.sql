CREATE TABLE pages(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_id INTEGER REFERENCES pages(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'page' CHECK (kind IN ('page', 'database')),
  title TEXT NOT NULL DEFAULT '',
  icon TEXT,
  cover TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  favourite INTEGER NOT NULL DEFAULT 0,
  full_width INTEGER NOT NULL DEFAULT 0,
  small_text INTEGER NOT NULL DEFAULT 0,
  subject_id INTEGER,
  content TEXT NOT NULL DEFAULT '[]',
  rev INTEGER NOT NULL DEFAULT 1,
  -- database item: values by property id, unique number, template
  props TEXT NOT NULL DEFAULT '{}',
  serial INTEGER,
  is_template INTEGER NOT NULL DEFAULT 0,
  next_serial INTEGER NOT NULL DEFAULT 1,
  -- trashed page that took this one along; equal to id for the one the user deleted
  trash_root INTEGER,
  trashed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX pages_parent ON pages(parent_id, position);
CREATE INDEX pages_updated ON pages(updated_at);

CREATE TABLE links(
  src INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  dst INTEGER NOT NULL,
  PRIMARY KEY (src, dst)
) WITHOUT ROWID;
CREATE INDEX links_dst ON links(dst);

CREATE TABLE versions(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL
);
CREATE INDEX versions_page ON versions(page_id, at);

CREATE TABLE files(
  sha TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

-- config: settings of the type, in JSON (options, format...). A new type needs no migration.
CREATE TABLE properties(
  id TEXT PRIMARY KEY,
  database_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  config TEXT NOT NULL DEFAULT '{}',
  position INTEGER NOT NULL
);
CREATE INDEX properties_database ON properties(database_id, position);

CREATE TABLE views(
  id TEXT PRIMARY KEY,
  database_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  config TEXT NOT NULL DEFAULT '{}',
  position INTEGER NOT NULL
);
CREATE INDEX views_database ON views(database_id, position);

CREATE VIRTUAL TABLE pages_fts USING fts5(title, body, tokenize = 'unicode61 remove_diacritics 2');
