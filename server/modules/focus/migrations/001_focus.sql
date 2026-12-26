CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  focus_minutes INTEGER NOT NULL DEFAULT 50,
  short_minutes INTEGER NOT NULL DEFAULT 10,
  long_minutes INTEGER NOT NULL DEFAULT 20,
  long_every INTEGER NOT NULL DEFAULT 4,
  scene TEXT NOT NULL DEFAULT 'dessin',
  animation INTEGER NOT NULL DEFAULT 1
);
INSERT INTO settings(id) VALUES (1);

CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  subject_id INTEGER,
  archived INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX categories_active_name ON categories(name COLLATE NOCASE) WHERE archived = 0;

-- running: in progress or paused; review: stopped, the end note is still to be written.
CREATE TABLE sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('focus', 'break')),
  rest TEXT CHECK (rest IN ('short', 'long')),
  intention TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES categories(id),
  planned_s INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  day TEXT NOT NULL,            -- local day of the start, set once and for all
  state TEXT NOT NULL CHECK (state IN ('running', 'review', 'done', 'abandoned')),
  note TEXT NOT NULL DEFAULT '',
  corrected_minutes INTEGER
);
CREATE UNIQUE INDEX sessions_one_active ON sessions((state IN ('running', 'review'))) WHERE state IN ('running', 'review');
CREATE INDEX sessions_day ON sessions(day);

CREATE TABLE pauses (
  id INTEGER PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX pauses_session ON pauses(session_id);
CREATE UNIQUE INDEX pauses_one_open ON pauses(session_id) WHERE ended_at IS NULL;
