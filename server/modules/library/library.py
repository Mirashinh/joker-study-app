"""Folders, documents, pages and highlights."""
import hashlib
import json
import os
import re
import shutil
import sqlite3
from pathlib import Path
from typing import BinaryIO, Callable

from fastapi import HTTPException

from . import pdf, text

MAX_BYTES = 500 * 1024 * 1024
SUBFOLDERS = """WITH RECURSIVE inside(id) AS (SELECT ? UNION
  SELECT f.id FROM folders f JOIN inside ON f.parent_id = inside.id) """


def missing(what: str) -> HTTPException:
    return HTTPException(404, f"{what} not found.")


class Library:
    def __init__(self, ctx):
        from .schema import MIGRATIONS
        self.ctx, self.store = ctx, ctx.open_store(MIGRATIONS)
        self.wake: Callable[[], None] = lambda: None  # wakes the background reader
        with ctx.lock:
            for part in self.files.glob("*.part"):  # copy interrupted by a sudden stop
                part.unlink(missing_ok=True)

    @property
    def files(self) -> Path:
        return self.ctx.data_dir / "files"

    def path(self, sha: str) -> Path:
        return self.files / f"{sha}.pdf"

    def now(self) -> str:
        return self.ctx.now().isoformat()

    # --- folders

    def folders(self) -> list[dict]:
        with self.store.connect() as db:
            return [dict(r) for r in db.execute(
                "SELECT f.id, f.name, f.parent_id, f.subject_id, count(d.id) AS documents FROM folders f "
                "LEFT JOIN documents d ON d.folder_id = f.id GROUP BY f.id ORDER BY f.name COLLATE NOCASE")]

    @staticmethod
    def _folder(db: sqlite3.Connection, folder_id: int | None) -> dict | None:
        if folder_id is None:
            return None
        row = db.execute("SELECT id, name, parent_id, subject_id FROM folders WHERE id = ?", (folder_id,)).fetchone()
        if not row:
            raise missing("Folder")
        return dict(row)

    @staticmethod
    def _free(db, name: str, parent_id: int | None, but: int | None = None):
        if db.execute("SELECT 1 FROM folders WHERE name = ? AND parent_id IS ? AND id IS NOT ?",
                      (name, parent_id, but)).fetchone():
            raise HTTPException(409, "A folder already has this name here.")

    def add_folder(self, name: str, parent_id: int | None, subject_id: int | None) -> dict:
        with self.store.connect() as db:
            parent = self._folder(db, parent_id)
            self._free(db, name, parent_id)
            subject_id = subject_id if subject_id is not None or not parent else parent["subject_id"]
            cur = db.execute("INSERT INTO folders(name, parent_id, subject_id) VALUES (?, ?, ?)", (name, parent_id, subject_id))
            return self._folder(db, cur.lastrowid)

    def edit_folder(self, folder_id: int, change: dict) -> dict:
        with self.store.connect() as db:
            new = self._folder(db, folder_id) | change
            self._folder(db, new["parent_id"])
            if db.execute(SUBFOLDERS + "SELECT 1 FROM inside WHERE id = ?", (folder_id, new["parent_id"])).fetchone():
                raise HTTPException(400, "A folder cannot go inside itself.")
            self._free(db, new["name"], new["parent_id"], folder_id)
            db.execute("UPDATE folders SET name = ?, parent_id = ?, subject_id = ? WHERE id = ?",
                       (new["name"], new["parent_id"], new["subject_id"], folder_id))
            return self._folder(db, folder_id)

    def folder_content(self, folder_id: int) -> dict:
        with self.store.connect() as db:
            self._folder(db, folder_id)
            row = db.execute(SUBFOLDERS + "SELECT count(*) - 1 AS folders, (SELECT count(*) FROM documents "
                             "WHERE folder_id IN (SELECT id FROM inside)) AS documents FROM inside", (folder_id,)).fetchone()
            return dict(row)

    def delete_folder(self, folder_id: int):
        with self.store.connect() as db:
            self._folder(db, folder_id)
            shas = [r["sha"] for r in db.execute(
                SUBFOLDERS + "SELECT sha FROM documents WHERE folder_id IN (SELECT id FROM inside)", (folder_id,))]
            db.execute("DELETE FROM folders WHERE id = ?", (folder_id,))
        self._forget(shas)

    def _forget(self, shas: list[str]):
        with self.ctx.lock:
            for sha in shas:
                self.path(sha).unlink(missing_ok=True)

    def _ensure_path(self, db, parts: list[str], parent_id: int | None) -> int | None:
        for name in parts:
            row = db.execute("SELECT id FROM folders WHERE name = ? AND parent_id IS ?", (name, parent_id)).fetchone()
            parent = self._folder(db, parent_id)
            parent_id = row["id"] if row else db.execute(
                "INSERT INTO folders(name, parent_id, subject_id) VALUES (?, ?, ?)",
                (name, parent_id, parent and parent["subject_id"])).lastrowid
        return parent_id

    # --- documents

    def add(self, source: BinaryIO, path: str, folder_id: int | None) -> dict:
        """Import a PDF. The path only names the document and its folders, it is never used to write on disk."""
        source.seek(0, os.SEEK_END)
        size = source.tell()
        if size > MAX_BYTES:
            raise HTTPException(413, f"This file is too large ({size >> 20} MB). The maximum is {MAX_BYTES >> 20} MB.")
        *parents, name = [" ".join(p.split())[:120] for p in re.split(r"[/\\]+", path) if p.strip() not in ("", ".", "..")] or ["Untitled"]
        source.seek(0)
        sha = hashlib.file_digest(source, "sha256").hexdigest()
        with self.store.connect() as db:
            known = db.execute("SELECT id FROM documents WHERE sha = ?", (sha,)).fetchone()
            if known and self.path(sha).is_file():
                return self._document(db, known["id"]) | {"duplicate": True}
        source.seek(0)
        part = self.files / f"{sha}.{os.urandom(4).hex()}.part"
        try:
            with self.ctx.lock:
                self.files.mkdir(exist_ok=True)
                with part.open("wb") as out:
                    shutil.copyfileobj(source, out, 1 << 20)
            with pdf.Document(part) as doc:  # outside the shared lock
                pages = doc.pages
            with self.store.connect() as db:
                known = db.execute("SELECT id FROM documents WHERE sha = ?", (sha,)).fetchone()
                if known:  # imported twice at once, or file missing: put it back in place
                    doc_id = known["id"]
                    db.execute("UPDATE documents SET status = 'indexing', error = NULL WHERE id = ? AND status = 'failed'", (doc_id,))
                else:
                    folder = self._ensure_path(db, parents, folder_id and self._folder(db, folder_id)["id"])
                    subject = folder and self._folder(db, folder)["subject_id"]
                    doc_id = db.execute(
                        "INSERT INTO documents(sha, title, folder_id, subject_id, size, pages, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (sha, re.sub(r"\.pdf$", "", name, flags=re.I) or name, folder, subject, size, pages, self.now())).lastrowid
                os.replace(part, self.path(sha))
                out = self._document(db, doc_id)
        except pdf.Unreadable as e:
            raise HTTPException(400, str(e))
        except OSError as e:
            raise HTTPException(500, f"Copy failed: {e.strerror or e}. Check the free space on your disk, then try again.")
        finally:
            part.unlink(missing_ok=True)
        self.wake()
        return out | {"duplicate": bool(known)}

    @staticmethod
    def _document(db, doc_id: int) -> dict:
        row = db.execute("SELECT * FROM documents WHERE id = ?", (doc_id,)).fetchone()
        if not row:
            raise missing("Document")
        done = db.execute("SELECT count(*) FROM pages WHERE document_id = ?", (doc_id,)).fetchone()[0]
        doubtful = [r["number"] for r in db.execute(
            "SELECT number FROM pages WHERE document_id = ? AND confidence < ? ORDER BY number", (doc_id, pdf.DOUBT))]
        return dict(row) | {"done": done, "doubtful": doubtful}

    def document(self, doc_id: int) -> dict:
        with self.store.connect() as db:
            return self._document(db, doc_id)

    def items(self, folder_id: int | None) -> dict:
        with self.store.connect() as db:
            path, at = [], self._folder(db, folder_id)
            while at:
                path.insert(0, at)
                at = self._folder(db, at["parent_id"])
            folders = [dict(r) for r in db.execute(
                "SELECT f.id, f.name, f.parent_id, f.subject_id, (SELECT count(*) FROM documents d WHERE d.folder_id = f.id) "
                "AS documents FROM folders f WHERE f.parent_id IS ? ORDER BY f.name COLLATE NOCASE", (folder_id,))]
            ids = [r["id"] for r in db.execute(
                "SELECT id FROM documents WHERE folder_id IS ? ORDER BY title COLLATE NOCASE", (folder_id,))]
            return {"path": path, "folders": folders, "documents": [self._document(db, i) for i in ids]}

    def edit_document(self, doc_id: int, change: dict) -> dict:
        with self.store.connect() as db:
            new = self._document(db, doc_id)
            page = change.pop("last_page", None)
            new |= change
            self._folder(db, new["folder_id"])
            if page is not None:
                new |= {"last_page": min(max(page, 1), new["pages"]), "opened_at": self.now()}
            db.execute("UPDATE documents SET title = ?, folder_id = ?, subject_id = ?, last_page = ?, opened_at = ? WHERE id = ?",
                       (new["title"], new["folder_id"], new["subject_id"], new["last_page"], new["opened_at"], doc_id))
            return self._document(db, doc_id)

    def delete_document(self, doc_id: int):
        sha = self.document(doc_id)["sha"]
        with self.store.connect() as db:
            db.execute("DELETE FROM documents WHERE id = ?", (doc_id,))
        self._forget([sha])

    def recents(self) -> list[dict]:
        with self.store.connect() as db:
            return [{"title": r["title"], "href": f"/library/doc/{r['id']}", "at": r["opened_at"]} for r in db.execute(
                "SELECT id, title, opened_at FROM documents WHERE opened_at IS NOT NULL ORDER BY opened_at DESC LIMIT 8")]

    # --- document content

    def open(self, doc_id: int) -> pdf.Document:
        path = self.path(self.document(doc_id)["sha"])
        try:
            return pdf.Document(path)
        except FileNotFoundError:
            raise missing("This document's file")
        except pdf.Unreadable as e:
            raise HTTPException(400, str(e))

    def page(self, doc_id: int, number: int) -> pdf.Page:
        """Page already read, or read on the spot (without OCR)."""
        with self.store.connect() as db:
            row = db.execute("SELECT text, words, ocr, confidence FROM pages WHERE document_id = ? AND number = ?",
                             (doc_id, number)).fetchone()
        if row:
            return pdf.Page.load(*row)
        with self.open(doc_id) as doc:
            if not 1 <= number <= doc.pages:
                raise missing("Page")
            return doc.read(number, ocr=False)

    def find(self, doc_id: int, query: str, limit: int = 300) -> dict:
        """Every occurrence of a text in a document, ignoring accents and case."""
        wanted = " ".join(text.fold(query).split())
        with self.store.connect() as db:
            self._document(db, doc_id)
            pages = db.execute("SELECT number, text, words, ocr, confidence FROM pages WHERE document_id = ? ORDER BY number",
                               (doc_id,)).fetchall()
        hits, total = [], 0
        for number, body, *rest in pages if wanted else ():
            page, folded, at = None, text.fold(body), -1
            while (at := folded.find(wanted, at + 1)) >= 0:
                total += 1
                if len(hits) < limit:
                    page = page or pdf.Page.load(body, *rest)
                    hits.append({"page": number, "rects": page.rects(at, at + len(wanted))})
        return {"hits": hits, "total": total}

    # --- highlights

    @staticmethod
    def _highlight(row) -> dict:
        return dict(row) | {"rects": json.loads(row["rects"])}

    def highlights(self, doc_id: int) -> list[dict]:
        with self.store.connect() as db:
            return [self._highlight(r) for r in db.execute(
                "SELECT * FROM highlights WHERE document_id = ? ORDER BY page, id", (doc_id,))]

    def add_highlight(self, doc_id: int, number: int, start: int, end: int, color: str, note: str) -> dict:
        page = self.page(doc_id, number)
        chosen, rects = page.text[start:end].strip(), page.rects(start, end)
        if not chosen or not rects:
            raise HTTPException(400, "First select some text on the page.")
        with self.store.connect() as db:
            self._document(db, doc_id)
            cur = db.execute("INSERT INTO highlights(document_id, page, color, note, text, rects, created_at) "
                             "VALUES (?, ?, ?, ?, ?, ?, ?)", (doc_id, number, color, note, chosen, json.dumps(rects), self.now()))
            return self._highlight(db.execute("SELECT * FROM highlights WHERE id = ?", (cur.lastrowid,)).fetchone())

    def edit_highlight(self, highlight_id: int, change: dict) -> dict:
        with self.store.connect() as db:
            row = db.execute("UPDATE highlights SET note = coalesce(?, note), color = coalesce(?, color) WHERE id = ? RETURNING *",
                             (change.get("note"), change.get("color"), highlight_id)).fetchone()
        if not row:
            raise missing("Highlight")
        return self._highlight(row)

    def delete_highlight(self, highlight_id: int):
        with self.store.connect() as db:
            db.execute("DELETE FROM highlights WHERE id = ?", (highlight_id,))
