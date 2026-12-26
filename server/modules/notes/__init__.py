"""Notes module: nested pages, editor, databases, Markdown import and export."""
from pathlib import Path

from .api import build_router
from . import pages


class Notes:
    def __init__(self, ctx):
        self.ctx = ctx
        self.store = ctx.open_store(Path(__file__).parent / "migrations")
        self.router = build_router(ctx, self.store)
        ctx.provide("notes.search", self.search)

    def search(self, query: str, limit: int = 8) -> list[dict]:
        """For other modules. `text` is the full text of the page, `href` its address in the app."""
        with self.store.connect() as db:
            hits = pages.search(db, query, limit)
        return [{"id": h["id"], "title": h["title"] or "Untitled", "href": f"/notes/{h['id']}", "text": h["text"].strip(),
                 "snippet": h["snippet"].replace("\x02", "").replace("\x03", "")} for h in hits]


def create(ctx) -> Notes:
    return Notes(ctx)
