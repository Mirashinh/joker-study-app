"""Library tables. A published migration never changes: add a new one."""
MIGRATIONS = {"001": """
CREATE TABLE folders(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  parent_id INTEGER REFERENCES folders(id) ON DELETE CASCADE,
  subject_id INTEGER);
CREATE TABLE documents(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sha TEXT NOT NULL UNIQUE,              -- file name in files/
  title TEXT NOT NULL,
  folder_id INTEGER REFERENCES folders(id) ON DELETE CASCADE,
  subject_id INTEGER,
  size INTEGER NOT NULL,
  pages INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'indexing' CHECK (status IN ('indexing', 'ready', 'failed')),
  error TEXT,
  language TEXT,
  last_page INTEGER NOT NULL DEFAULT 1,
  added_at TEXT NOT NULL,
  opened_at TEXT);
CREATE INDEX documents_folder ON documents(folder_id);
CREATE TABLE pages(
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  text TEXT NOT NULL,
  words BLOB NOT NULL,                   -- positions, see pdf.Page
  ocr INTEGER NOT NULL,
  confidence REAL,                       -- only after OCR; 0 if reading failed
  PRIMARY KEY (document_id, number)) WITHOUT ROWID;
CREATE TABLE passages(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page INTEGER NOT NULL,
  start INTEGER NOT NULL,                -- position in pages.text
  stop INTEGER NOT NULL,
  section TEXT NOT NULL);
CREATE INDEX passages_document ON passages(document_id, page);
CREATE VIRTUAL TABLE words USING fts5(section, body, content='', contentless_delete=1,
  tokenize='unicode61 remove_diacritics 2', prefix='4');
CREATE TRIGGER passages_gone AFTER DELETE ON passages BEGIN DELETE FROM words WHERE rowid = old.id; END;
CREATE TABLE vectors(
  passage_id INTEGER PRIMARY KEY REFERENCES passages(id) ON DELETE CASCADE,
  model TEXT NOT NULL,                   -- only vectors of the same model are compared
  data BLOB NOT NULL);                   -- float32, norme 1
CREATE TABLE highlights(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page INTEGER NOT NULL,
  color TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  rects TEXT NOT NULL,
  created_at TEXT NOT NULL);
CREATE INDEX highlights_document ON highlights(document_id, page);
CREATE TABLE threads(                    -- without document or folder: the whole library
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER REFERENCES documents(id) ON DELETE CASCADE,
  folder_id INTEGER REFERENCES folders(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL);
CREATE TABLE messages(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  text TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'answer',   -- answer, missing, summary
  stopped INTEGER NOT NULL DEFAULT 0,
  sources TEXT NOT NULL DEFAULT '{}',    -- cited number -> document, page, start, end
  created_at TEXT NOT NULL);
CREATE INDEX messages_thread ON messages(thread_id);
"""}
