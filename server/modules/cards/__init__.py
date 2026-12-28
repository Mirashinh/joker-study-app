"""Cards module: a real Anki collection (the `anki` package), dressed by the app."""
import tempfile
from contextlib import contextmanager
from pathlib import Path
from typing import Annotated

from anki.collection import SearchNode
from anki.decks import DeckId
from fastapi import APIRouter, File, Form, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, StringConstraints
from starlette.background import BackgroundTask

from . import decks, notes, package, review
from .engine import Engine, Problem, Route, need_deck
from .proposals import MAX_SIDE, Proposals
from .render import render
from .richtext import from_text

MIGRATIONS = {"001": """
CREATE TABLE decks(            -- what Anki does not know about a deck
  id INTEGER PRIMARY KEY,
  subject_id INTEGER,
  reviewed_at TEXT
);
CREATE TABLE sources(          -- where an accepted note comes from
  note_id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  href TEXT NOT NULL
);
CREATE TABLE proposals(
  id INTEGER PRIMARY KEY,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  source_title TEXT NOT NULL,
  source_href TEXT NOT NULL,
  created_at TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'accepted', 'rejected')),
  note_id INTEGER
);
CREATE INDEX proposals_state ON proposals(state);
"""}

# Media may come from an unknown deck: it never runs with the app's rights.
MEDIA_HEADERS = {
    "Content-Security-Policy": "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'",
    "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache"}
MEDIA_TYPES = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
    ".avif": "image/avif", ".svg": "image/svg+xml", ".bmp": "image/bmp", ".ico": "image/x-icon",
    ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".wav": "audio/wav",
    ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac", ".mp4": "video/mp4", ".m4v": "video/mp4",
    ".webm": "video/webm", ".mov": "video/quicktime", ".ogv": "video/ogg", ".css": "text/css", ".js": "text/javascript"}

Text = Annotated[str, StringConstraints(max_length=200_000)]
DeckName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Side = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_SIDE)]


class DeckIn(BaseModel):
    name: DeckName


class SubjectIn(BaseModel):
    subject_id: int | None


class OptionsIn(BaseModel):
    new_per_day: int = Field(ge=0, le=9999)
    reviews_per_day: int = Field(ge=0, le=9999)
    desired_retention: float = Field(ge=.7, le=.99)
    learn_steps: str = Field(max_length=200)
    relearn_steps: str = Field(max_length=200)
    only_this_deck: bool = True


class ExtendIn(BaseModel):
    new: int = Field(0, ge=0, le=9999)
    review: int = Field(0, ge=0, le=9999)


class FilteredIn(BaseModel):
    name: DeckName
    search: str = Field(max_length=2000)
    limit: int = Field(100, ge=1, le=99_999)
    order: int = 0
    reschedule: bool = True


class AnswerIn(BaseModel):
    card_id: int
    rating: int = Field(ge=1, le=4)
    taken_ms: int = Field(0, ge=0, le=2 ** 31)


class CompareIn(BaseModel):
    typed: str = Field(max_length=5000)


class CheckIn(BaseModel):
    notetype_id: int
    fields: list[Text]
    note_id: int | None = None


class NoteIn(BaseModel):
    notetype_id: int
    deck_id: int
    fields: list[Text]
    tags: list[str] = []


class NotePatch(BaseModel):
    fields: list[Text]
    tags: list[str] = []


class SearchIn(BaseModel):
    query: str = Field("", max_length=5000)
    sort: str = "noteFld"
    reverse: bool = False


class IdsIn(BaseModel):
    ids: list[int] = Field(max_length=500)


class BulkIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=200_000)
    action: str
    value: int | str | None = None


class SourceIn(BaseModel):
    title: str = Field(max_length=500)
    href: str = Field(max_length=2000)


class GenerateIn(BaseModel):
    text: str = Field(max_length=2_000_000)
    source: SourceIn
    count: int = Field(8, ge=1, le=40)


class ProposalIn(BaseModel):
    front: Side
    back: Side


class AcceptIn(IdsIn):
    deck_id: int
    both_ways: bool = False


class RejectIn(IdsIn):
    restore: bool = False


class Cards:
    def __init__(self, ctx):
        self.ctx, self.engine = ctx, Engine(ctx)
        self.store = ctx.open_store(MIGRATIONS)
        self.proposals = Proposals(ctx, self.store, self._known)
        ctx.provide("cards.propose", self.proposals.add)
        self.router = APIRouter(route_class=Route)
        self._deck_routes()
        self._review_routes()
        self._note_routes()
        self._browse_routes()
        self._package_routes()
        self._proposal_routes()

    # called by backup and restore
    def pause(self):
        self.engine.close()

    def resume(self):
        """Nothing to do: the collection, maybe another one, reopens when next needed."""

    # --- tools

    @contextmanager
    def _both(self):
        """The collection and the module's database, committed together."""
        with self.engine.open() as col, self.store.connect() as db:
            yield col, db

    def _known(self, fronts: list[str]) -> set[str]:
        with self.engine.open() as col:
            basic = self._stock(col, "basic")
            return {f for f in fronts if notes.check(col, basic, [from_text(f), ""], None) == "duplicate"}

    @staticmethod
    def _stock(col, kind: str) -> int:
        for m in col.models.all():
            if notes.kind_of(m) == kind:
                return m["id"]
        raise Problem("The basic note type is missing from the collection.")

    def _source(self, note_id: int) -> dict | None:
        with self.store.connect() as db:
            row = db.execute("SELECT title, href FROM sources WHERE note_id = ?", (note_id,)).fetchone()
        return dict(row) if row else None

    def _state(self, col, deck_id: int) -> dict:
        out = review.state(col, deck_id)
        if out["card"]:
            out["card"]["source"] = self._source(out["card"]["note_id"])
        return out

    # --- decks

    def _deck_routes(self):
        r = self.router

        @r.get("/decks")
        def tree():
            with self._both() as (col, db):
                subjects = {x["id"]: x["subject_id"] for x in db.execute("SELECT id, subject_id FROM decks")}
                return decks.tree(col, subjects)

        @r.post("/decks", status_code=201)
        def create(body: DeckIn):
            with self.engine.open() as col:
                return {"id": decks.create(col, body.name)}

        @r.patch("/decks/{deck_id}", status_code=204)
        def rename(deck_id: int, body: DeckIn):
            with self.engine.open() as col:
                decks.rename(col, deck_id, body.name)

        @r.delete("/decks/{deck_id}")
        def delete(deck_id: int):
            with self._both() as (col, db):
                need_deck(col, deck_id)
                gone = col.decks.deck_and_child_ids(DeckId(deck_id))
                db.executemany("DELETE FROM decks WHERE id = ?", [(d,) for d in gone])
                return {"cards": col.decks.remove([DeckId(deck_id)]).count}

        @r.put("/decks/{deck_id}/subject", status_code=204)
        def subject(deck_id: int, body: SubjectIn):
            with self._both() as (col, db):
                need_deck(col, deck_id)
                db.execute("INSERT INTO decks(id, subject_id) VALUES (?, ?) "
                           "ON CONFLICT(id) DO UPDATE SET subject_id = excluded.subject_id", (deck_id, body.subject_id))

        @r.get("/decks/{deck_id}/options")
        def options(deck_id: int):
            with self.engine.open() as col:
                return decks.show_options(col, deck_id)

        @r.put("/decks/{deck_id}/options")
        def set_options(deck_id: int, body: OptionsIn):
            with self.engine.open() as col:
                decks.save_options(col, deck_id, body)
                return decks.show_options(col, deck_id)

        @r.post("/decks/{deck_id}/unbury", status_code=204)
        def unbury(deck_id: int):
            with self.engine.open() as col:
                need_deck(col, deck_id)
                col.sched.unbury_deck(DeckId(deck_id))

        @r.post("/decks/{deck_id}/extend", status_code=204)
        def extend(deck_id: int, body: ExtendIn):
            """More cards for today only."""
            with self.engine.open() as col:
                review.select(col, deck_id)
                col.sched.extend_limits(body.new, body.review)

        @r.get("/filtered/{deck_id}")
        def filtered(deck_id: int):
            with self.engine.open() as col:
                return decks.show_filtered(col, deck_id)

        @r.put("/filtered/{deck_id}")
        def set_filtered(deck_id: int, body: FilteredIn):
            """0 creates a filtered deck."""
            with self.engine.open() as col:
                return {"id": decks.save_filtered(col, deck_id, **body.model_dump())}

        @r.post("/filtered/{deck_id}/rebuild")
        def rebuild(deck_id: int):
            with self.engine.open() as col:
                need_deck(col, deck_id)
                return {"cards": col.sched.rebuild_filtered_deck(DeckId(deck_id)).count}

        @r.post("/filtered/{deck_id}/empty", status_code=204)
        def empty(deck_id: int):
            with self.engine.open() as col:
                need_deck(col, deck_id)
                col.sched.empty_filtered_deck(DeckId(deck_id))

        @r.get("/stats")
        def stats(deck_id: int | None = None, days: Annotated[int, Field(ge=7, le=365)] = 30):
            with self.engine.open() as col:
                return decks.stats(col, deck_id, days)

        @r.get("/recents")
        def recents():
            with self._both() as (col, db):
                rows = db.execute("SELECT id, reviewed_at FROM decks WHERE reviewed_at IS NOT NULL "
                                  "ORDER BY reviewed_at DESC LIMIT 20").fetchall()
                named = [(x, col.decks.name_if_exists(x["id"])) for x in rows]
                return [{"id": x["id"], "name": n, "at": x["reviewed_at"]} for x, n in named if n][:8]

    # --- review

    def _review_routes(self):
        r = self.router

        @r.get("/review/{deck_id}")
        def current(deck_id: int):
            with self.engine.open() as col:
                return self._state(col, deck_id)

        @r.post("/review/{deck_id}/answer")
        def answer(deck_id: int, body: AnswerIn):
            with self.engine.open() as col:
                leech = review.answer(col, deck_id, body.card_id, body.rating, body.taken_ms)
                with self.store.connect() as db:
                    db.execute("INSERT INTO decks(id, reviewed_at) VALUES (?, ?) "
                               "ON CONFLICT(id) DO UPDATE SET reviewed_at = excluded.reviewed_at",
                               (deck_id, self.ctx.now().isoformat()))
                return {**self._state(col, deck_id), "leech": leech}

        @r.post("/undo")
        def undo():
            with self._both() as (col, db):
                name = review.undo_name(col)
                if not name:
                    raise Problem("Nothing to undo.")
                recent = db.execute("SELECT id, note_id FROM proposals WHERE state = 'accepted' ORDER BY id DESC LIMIT 500"
                                    ).fetchall()

                def alive() -> set[int]:
                    return {x["id"] for x in recent if col.db.scalar("select 1 from notes where id = ?", x["note_id"])}
                before = alive()
                col.undo()
                # the note created by a suggestion was just undone: the suggestion goes back to the inbox
                db.executemany("UPDATE proposals SET state = 'waiting', note_id = NULL WHERE id = ?",
                               [(i,) for i in before - alive()])
                return {"undone": name, "undo": review.undo_name(col)}

        @r.get("/undo")
        def undo_status():
            with self.engine.open() as col:
                return {"undo": review.undo_name(col)}

        @r.get("/cards/{card_id}")
        def show(card_id: int):
            with self.engine.open() as col:
                card = col.get_card(card_id)
                return {**render(col, card), "id": card_id, "note_id": card.nid, "source": self._source(card.nid)}

        @r.post("/cards/{card_id}/compare")
        def compare(card_id: int, body: CompareIn):
            with self.engine.open() as col:
                return {"answer": render(col, col.get_card(card_id), body.typed)["answer"]}

    # --- notes and media

    def _note_routes(self):
        r = self.router

        @r.get("/notetypes")
        def notetypes():
            with self.engine.open() as col:
                return notes.notetypes(col)

        @r.get("/tags")
        def tags():
            with self.engine.open() as col:
                return col.tags.all()

        @r.get("/notes/{note_id}")
        def show(note_id: int):
            with self.engine.open() as col:
                return {**notes.show(col, note_id), "source": self._source(note_id)}

        @r.post("/notes/check")
        def check(body: CheckIn):
            with self.engine.open() as col:
                problem = notes.check(col, body.notetype_id, body.fields, body.note_id)
                return {"problem": problem, "query":
                        notes.twins(col, body.notetype_id, body.fields[0]) if problem == "duplicate" else None}

        @r.post("/notes", status_code=201)
        def add(body: NoteIn):
            with self.engine.open() as col:
                note = notes.draft(col, body.notetype_id, body.fields, body.tags)
                notes.add(col, [note], body.deck_id)
                return {"id": note.id, "cards": len(note.card_ids())}

        @r.put("/notes/{note_id}")
        def update(note_id: int, body: NotePatch):
            with self.engine.open() as col:
                return {"empty_cards": notes.update(col, note_id, body.fields, body.tags)}

        @r.post("/media", status_code=201)
        def upload(file: Annotated[UploadFile, File()]):
            if (file.size or 0) > 20 * 1024 ** 2:
                raise Problem("This image is larger than 20 MB.", 413)
            data = file.file.read()
            with self.engine.open() as col:
                return {"name": notes.add_image(col, file.filename or "", file.content_type or "", data)}

        @r.get("/media/{name:path}")
        def media(name: str):
            folder = self.ctx.data_dir / "collection.media"
            path = folder / name
            if "/" in name or "\\" in name or "\0" in name or name in ("", ".", "..") \
                    or path.is_symlink() or not path.is_file():
                raise Problem("Media not found.", 404)
            kind = MEDIA_TYPES.get(path.suffix.lower())
            headers = MEDIA_HEADERS if kind else {**MEDIA_HEADERS, "Content-Disposition": "attachment"}
            return FileResponse(path, media_type=kind or "application/octet-stream", headers=headers)

    # --- browser

    def _browse_routes(self):
        r = self.router

        @r.post("/search")
        def search(body: SearchIn):
            with self.engine.open() as col:
                return {"ids": notes.search(col, body.query, body.sort, body.reverse)}

        @r.post("/rows")
        def rows(body: IdsIn):
            with self.engine.open() as col:
                return notes.rows(col, body.ids)

        @r.post("/bulk")
        def bulk(body: BulkIn):
            with self.engine.open() as col:
                return {"changed": notes.bulk(col, body.ids, body.action, body.value), "undo": review.undo_name(col)}

        @r.get("/deck-query/{deck_id}")
        def deck_query(deck_id: int):
            with self.engine.open() as col:
                return {"query": col.build_search_string(SearchNode(deck=need_deck(col, deck_id)["name"]))}

    # --- import, export

    def _package_routes(self):
        r = self.router

        @r.post("/import")
        def load(file: Annotated[UploadFile, File()], scheduling: Annotated[bool, Form()] = True):
            if not (file.filename or "").lower().endswith((".apkg", ".colpkg")):
                raise Problem("Choose an .apkg or .colpkg file exported from Anki.")
            if (file.size or 0) > package.MAX_FILE:
                raise Problem("This file is larger than 1 GB. Export your decks one by one.", 413)
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "import.apkg"
                with path.open("wb") as out:
                    while chunk := file.file.read(1 << 20):
                        out.write(chunk)
                package.inspect(path)
                with self.engine.importing() as col:
                    return package.load(col, path, scheduling)

        @r.get("/decks/{deck_id}/export")
        def export(deck_id: int, scheduling: bool = True, media: bool = True):
            tmp = tempfile.TemporaryDirectory()
            try:
                path = Path(tmp.name) / "export.apkg"
                with self.engine.open() as col:
                    name = package.save(col, deck_id, path, scheduling, media)
            except BaseException:
                tmp.cleanup()
                raise
            return FileResponse(path, filename=name, media_type="application/octet-stream",
                                background=BackgroundTask(tmp.cleanup))

    # --- inbox

    def _proposal_routes(self):
        r = self.router

        @r.get("/proposals")
        def waiting():
            return self.proposals.waiting()

        @r.get("/proposals/count")
        def count():
            return {"count": self.proposals.count()}

        @r.post("/proposals/generate")
        def generate(body: GenerateIn):
            if not body.text.strip():
                raise Problem("This passage has no text.")
            return self.proposals.generate(body.text, body.source.model_dump(), body.count)

        @r.patch("/proposals/{proposal_id}", status_code=204)
        def edit(proposal_id: int, body: ProposalIn):
            self.proposals.edit(proposal_id, body.front, body.back)

        @r.post("/proposals/reject", status_code=204)
        def reject(body: RejectIn):
            self.proposals.reject(body.ids, body.restore)

        @r.post("/proposals/accept")
        def accept(body: AcceptIn):
            with self._both() as (col, db):
                marks = ",".join("?" * len(body.ids))
                rows = db.execute(f"SELECT * FROM proposals WHERE state = 'waiting' AND id IN ({marks}) ORDER BY id",
                                  body.ids).fetchall()
                if not rows:
                    raise Problem("These suggestions have already been handled.", 404)
                kind = self._stock(col, "reversed" if body.both_ways else "basic")
                made = [notes.draft(col, kind, [from_text(x["front"]), from_text(x["back"])], []) for x in rows]
                notes.add(col, made, body.deck_id)
                for x, note in zip(rows, made):
                    db.execute("UPDATE proposals SET state = 'accepted', note_id = ? WHERE id = ?", (note.id, x["id"]))
                    if x["source_title"]:
                        db.execute("INSERT OR REPLACE INTO sources VALUES (?, ?, ?)",
                                   (note.id, x["source_title"], x["source_href"]))
                return {"added": len(made)}


def create(ctx) -> Cards:
    return Cards(ctx)
