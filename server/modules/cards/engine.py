"""Anki's engine, without Qt: one collection, opened on demand, protected by the app's lock."""
import html
import re
from contextlib import contextmanager

from anki._backend import RustBackend
from anki.collection import Collection
from anki.errors import AnkiException, DBError, NotFoundError
from fastapi import HTTPException, Request
from fastapi.routing import APIRoute

from ...backup import BackupError

# original ids of Anki's note types, independent of the language
KINDS = {1: "basic", 2: "reversed", 3: "optional", 4: "typing", 5: "cloze", 6: "occlusion"}
DEFAULT_DECK = 1
ISOLATES = re.compile("[\u2066-\u2069]")
TAGS = re.compile(r"<[^>]*>")


class Problem(HTTPException):
    """Error whose message is shown as is."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(status, message)


def clean(text: str) -> str:
    """Text coming from Anki, without its invisible direction marks."""
    return ISOLATES.sub("", text).strip()


def strip(field: str) -> str:
    """HTML of a field or a message, reduced to its text."""
    return html.unescape(TAGS.sub(" ", clean(field))).strip()


class Route(APIRoute):
    """Turn Anki's errors into readable messages."""

    def get_route_handler(self):
        handler = super().get_route_handler()

        async def run(request: Request):
            try:
                return await handler(request)
            except NotFoundError as e:
                raise Problem("Not found: this item may have been deleted.", 404) from e
            except AnkiException as e:
                raise Problem(strip(str(e)) or "Anki refused this action.") from e
        return run


class Engine:
    def __init__(self, ctx):
        self.lock, self.path, self._col = ctx.lock, ctx.data_dir / "collection.anki2", None
        self._importing = False

    @contextmanager
    def open(self):
        """The collection, for one thread at a time. Keep nothing from it after the block."""
        with self.lock:
            if self._importing:
                raise Problem("Cards are importing a deck. Try again when the import finishes.", 409)
            if self._col is None:
                self._col = self._load()
            yield self._col

    @contextmanager
    def importing(self):
        """Reserve the Anki collection while the import runs outside the app's shared lock."""
        with self.open() as col:
            self._importing = True
        try:
            yield col
        finally:
            with self.lock:
                self._importing = False

    def _load(self) -> Collection:
        try:
            col = Collection(str(self.path), backend=RustBackend(langs=["en"]))
        except DBError as e:
            raise Problem("Your card collection cannot be read. Restore a backup from “Backups”.",
                          500) from e
        if not col.get_config("fsrs"):
            col.set_config("fsrs", True)
        if not any(m.get("originalStockKind") == 6 for m in col.models.all()):
            col.add_image_occlusion_notetype()
            forget_history(col)
        return col

    def close(self):
        """Really close: the file can then be copied or replaced."""
        with self.lock:
            if self._importing:
                raise BackupError("Wait for the deck import to finish before backing up or restoring.")
            if self._col:
                self._col.close()
                self._col = None


def forget_history(col: Collection):
    """Clear the undo history: Anki does it on any direct write to its database."""
    col.db.execute("update col set mod = mod")


def kind_of(notetype: dict) -> str:
    return KINDS.get(notetype.get("originalStockKind", 0), "other")


def need_deck(col: Collection, deck_id: int) -> dict:
    deck = col.decks.get(deck_id, default=False)
    if not deck:
        raise Problem("This deck no longer exists.", 404)
    return deck
