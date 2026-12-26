"""Background reading: one page at a time, in order, then the vectors.

Everything left to do is read from the database: a stop, a backup or a restore at any time
only makes it resume at the first missing page."""
import logging
import threading

import numpy as np

from ...ai import AIUnavailable
from . import pdf, text
from .library import Library

POLL = 30.0   # seconds between two checks when there is nothing to do
BATCH = 16
log = logging.getLogger(__name__)


class Reader:
    def __init__(self, lib: Library):
        self.lib, self.store, self.ai = lib, lib.store, lib.ctx.ai
        self.model: str | None = None  # search model used on the last pass
        self._stop, self._wake = threading.Event(), threading.Event()
        self._thread: threading.Thread | None = None
        self._open: tuple[str, pdf.Document, list[dict]] | None = None
        lib.wake = self._wake.set

    def start(self):
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="library-reader", daemon=True)
        self._thread.start()

    def stop(self):
        self._stop.set()
        self._wake.set()
        if self._thread:
            self._thread.join(timeout=15)

    def _run(self):
        try:
            while not self._stop.is_set():
                self._wake.clear()
                try:
                    busy = self.read_next() or self.embed_next()
                except AIUnavailable:
                    busy = False
                except Exception:
                    log.exception("Background reading")
                    busy = False
                if not busy:
                    self._wake.wait(POLL)
        finally:
            self._close()

    def _close(self):
        if self._open:
            self._open[1].close()
            self._open = None

    # --- text

    def read_next(self) -> bool:
        """Read one page of the document closest to completion. False when nothing is left to read."""
        with self.store.connect() as db:
            doc = db.execute("SELECT id, sha, pages FROM documents WHERE status = 'indexing' ORDER BY pages, id LIMIT 1").fetchone()
            if doc:
                number = db.execute("SELECT coalesce(max(number), 0) + 1 FROM pages WHERE document_id = ?", (doc["id"],)).fetchone()[0]
        if not doc:
            self._close()
            return False
        if number > doc["pages"]:
            self._finish(doc)
            return True
        try:
            file, outline = self._file(doc["sha"])
        except (OSError, pdf.Unreadable) as e:
            why = str(e) if isinstance(e, pdf.Unreadable) else "File not found. Delete this document, then import it again."
            with self.store.connect() as db:
                db.execute("UPDATE documents SET status = 'failed', error = ? WHERE id = ? AND sha = ?", (why, doc["id"], doc["sha"]))
            return True
        try:
            page = file.read(number)
        except Exception:  # an unreadable page does not stop the document: it is flagged
            log.exception("Page %s unreadable", number)
            page = pdf.Page(*pdf.assemble([]), confidence=0.0)
        self._save(doc, number, page, outline)
        return True

    def _file(self, sha: str) -> tuple[pdf.Document, list[dict]]:
        if not self._open or self._open[0] != sha:
            self._close()
            file = pdf.Document(self.lib.path(sha))
            try:
                outline = file.outline()
            except Exception:
                log.exception("Unreadable outline")
                outline = []
            self._open = (sha, file, outline)
        return self._open[1:]

    def _save(self, doc, number: int, page: pdf.Page, outline: list[dict]):
        chapter = next((o["title"] for o in reversed(outline) if o["page"] <= number), None)
        parts = text.split(page.text, page.heads)
        with self.store.connect() as db:
            if not self._still(db, doc):
                return
            db.execute("INSERT INTO pages VALUES (?, ?, ?, ?, ?, ?)",
                       (doc["id"], number, page.text, page.dump(), page.ocr, page.confidence))
            for start, stop, head in parts:
                section = text.section(chapter, head)
                cur = db.execute("INSERT INTO passages(document_id, page, start, stop, section) VALUES (?, ?, ?, ?, ?)",
                                 (doc["id"], number, start, stop, section))
                db.execute("INSERT INTO words(rowid, section, body) VALUES (?, ?, ?)", (cur.lastrowid, section, page.text[start:stop]))

    def _finish(self, doc):
        with self.store.connect() as db:
            if self._still(db, doc):
                sample = " ".join(r["text"] for r in db.execute(
                    "SELECT text FROM pages WHERE document_id = ? ORDER BY number LIMIT 60", (doc["id"],)))
                db.execute("UPDATE documents SET status = 'ready', language = ? WHERE id = ?", (text.language(sample), doc["id"]))

    @staticmethod
    def _still(db, doc) -> bool:
        """The document may have been deleted, or the database restored, while reading the page."""
        return bool(db.execute("SELECT 1 FROM documents WHERE id = ? AND sha = ? AND status = 'indexing'",
                               (doc["id"], doc["sha"])).fetchone())

    # --- vectors

    def embed_next(self) -> bool:
        ask = """SELECT p.id, p.section, substr(g.text, p.start + 1, p.stop - p.start) AS body FROM passages p
                 JOIN pages g ON g.document_id = p.document_id AND g.number = p.page
                 LEFT JOIN vectors v ON v.passage_id = p.id AND v.model = ? WHERE v.passage_id IS NULL ORDER BY p.id LIMIT ?"""
        with self.store.connect() as db:
            if not db.execute("SELECT 1 FROM passages LIMIT 1").fetchone():
                return False
        self.model = self.ai.status()["embed_model"]
        if not self.model:
            return False
        with self.store.connect() as db:
            rows = [tuple(r) for r in db.execute(ask, (self.model, BATCH))]
        if not rows:
            return False
        found = self.ai.embed([f"{section}\n{body}" if section else body for _, section, body in rows])
        if self.ai.status()["embed_model"] != self.model:
            return True  # the model changed on the way: no telling which one answered
        with self.store.connect() as db:
            if [tuple(r) for r in db.execute(ask, (self.model, BATCH))] == rows:
                db.executemany("INSERT OR REPLACE INTO vectors VALUES (?, ?, ?)",
                               [(r[0], self.model, unit(v).tobytes()) for r, v in zip(rows, found, strict=True)])
        return True

    def meaning(self) -> dict:
        """Progress of the search by meaning."""
        with self.store.connect() as db:
            total = db.execute("SELECT count(*) FROM passages").fetchone()[0]
            done = db.execute("SELECT count(*) FROM vectors WHERE model = ?", (self.model,)).fetchone()[0]
        return {"model": self.model, "done": done, "total": total}


def unit(vector) -> np.ndarray:
    v = np.asarray(vector, np.float32)
    return v / (np.linalg.norm(v) or 1)
