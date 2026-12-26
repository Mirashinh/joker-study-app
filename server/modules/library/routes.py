"""Library API routes, mounted under /api/library."""
import json
import threading
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel, StringConstraints

from .chat import Chat, Run
from .library import Library, missing
from .search import Scope, Search
from .worker import Reader

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Color = Literal["jaune", "rouge", "cyan", "vert"]


class FolderIn(BaseModel):
    name: Name
    parent_id: int | None = None
    subject_id: int | None = None


class FolderPatch(BaseModel):
    name: Name = ""
    parent_id: int | None = None
    subject_id: int | None = None


class DocumentPatch(BaseModel):
    title: Name = ""
    folder_id: int | None = None
    subject_id: int | None = None
    last_page: int = 1


class HighlightIn(BaseModel):
    page: int
    start: int
    end: int
    color: Color
    note: str = ""


class HighlightPatch(BaseModel):
    color: Color | None = None
    note: str | None = None


class ThreadIn(BaseModel):
    document: int | None = None
    folder: int | None = None


class QuestionIn(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)] | None


class SummaryIn(BaseModel):
    first: int = 1
    last: int | None = None
    language: Literal["fr", "en"] = "en"


def scoped(document: int | None, folder: int | None) -> Scope:
    if folder is not None and document is not None:
        raise HTTPException(400, "Choose a document or a folder, not both.")
    return Scope(document, folder)


class Lines(StreamingResponse):
    """One JSON object per line, as it comes. If the browser leaves, the answer is closed at once."""

    def __init__(self, run: Run):
        super().__init__((json.dumps(e, ensure_ascii=False) + "\n" for e in run), media_type="application/x-ndjson")
        self.run = run

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:  # in a separate thread: closing writes to the database
            threading.Thread(target=self.run.close, daemon=True).start()


class Module:
    def __init__(self, ctx):
        self.lib = lib = Library(ctx)
        self.reader = reader = Reader(lib)
        self.search = Search(lib, reader)
        self.chat = Chat(lib, self.search)

        @asynccontextmanager
        async def lifespan(_):
            reader.start()
            yield
            self.chat.stop_all()
            reader.stop()

        self.router = APIRouter(lifespan=lifespan)
        self._library(self.router)
        self._chat(self.router)
        ctx.provide("library.search", self.find)

    def find(self, query: str, scope: dict | None = None, limit: int = 8) -> list[dict]:
        """Service library.search. `scope`: {"document": id} or {"folder": id}; nothing for the whole library.
        Each passage has document_id, title, page, section, text, href and score."""
        return self.search.run([query], Scope(**(scope or {})), limit).passages

    def _library(self, api: APIRouter):
        lib = self.lib

        @api.get("/folders")
        def folders():
            return lib.folders()

        @api.post("/folders", status_code=201)
        def add_folder(body: FolderIn):
            return lib.add_folder(body.name, body.parent_id, body.subject_id)

        @api.patch("/folders/{folder_id}")
        def edit_folder(folder_id: int, body: FolderPatch):
            return lib.edit_folder(folder_id, body.model_dump(exclude_unset=True))

        @api.get("/folders/{folder_id}/content")
        def folder_content(folder_id: int):
            return lib.folder_content(folder_id)

        @api.delete("/folders/{folder_id}", status_code=204)
        def delete_folder(folder_id: int):
            lib.delete_folder(folder_id)

        @api.get("/items")
        def items(folder: int | None = None):
            return lib.items(folder)

        @api.get("/recents")
        def recents():
            return lib.recents()

        @api.get("/progress")
        def progress():
            with lib.store.connect() as db:
                reading = [dict(r) for r in db.execute(
                    "SELECT d.id, d.title, d.pages, count(p.number) AS done FROM documents d LEFT JOIN pages p "
                    "ON p.document_id = d.id WHERE d.status = 'indexing' GROUP BY d.id ORDER BY d.pages, d.id")]
            return {"reading": reading, "meaning": self.reader.meaning()}

        @api.post("/documents", status_code=201)
        def add(file: Annotated[UploadFile, File()], path: Annotated[str, Form()], folder_id: Annotated[int | None, Form()] = None):
            return lib.add(file.file, path, folder_id)

        @api.get("/documents/{doc_id}")
        def document(doc_id: int):
            return lib.document(doc_id)

        @api.patch("/documents/{doc_id}")
        def edit_document(doc_id: int, body: DocumentPatch):
            return lib.edit_document(doc_id, body.model_dump(exclude_unset=True))

        @api.delete("/documents/{doc_id}", status_code=204)
        def delete_document(doc_id: int):
            lib.delete_document(doc_id)

        @api.get("/documents/{doc_id}/file")
        def file(doc_id: int):
            path = lib.path(lib.document(doc_id)["sha"])
            if not path.is_file():
                raise missing("This document's file")
            return FileResponse(path, media_type="application/pdf")

        @api.get("/documents/{doc_id}/cover")
        def cover(doc_id: int):
            with lib.open(doc_id) as doc:
                return Response(doc.cover(), media_type="image/jpeg", headers={"Cache-Control": "private, max-age=31536000"})

        @api.get("/documents/{doc_id}/outline")
        def outline(doc_id: int):
            with lib.open(doc_id) as doc:
                return doc.outline()

        @api.get("/documents/{doc_id}/pages/{number}")
        def page(doc_id: int, number: int):
            p = lib.page(doc_id, number)
            return {"text": p.text, "ocr": p.ocr, "doubtful": p.doubtful, "lines": p.lines()}

        @api.get("/documents/{doc_id}/pages/{number}/rects")
        def rects(doc_id: int, number: int, start: int, end: int):
            return lib.page(doc_id, number).rects(start, end)

        @api.get("/documents/{doc_id}/find")
        def find(doc_id: int, q: Annotated[str, Query(max_length=300)]):
            return lib.find(doc_id, q)

        @api.get("/documents/{doc_id}/highlights")
        def highlights(doc_id: int):
            return lib.highlights(doc_id)

        @api.post("/documents/{doc_id}/highlights", status_code=201)
        def add_highlight(doc_id: int, body: HighlightIn):
            return lib.add_highlight(doc_id, body.page, body.start, body.end, body.color, body.note)

        @api.patch("/highlights/{highlight_id}")
        def edit_highlight(highlight_id: int, body: HighlightPatch):
            return lib.edit_highlight(highlight_id, body.model_dump(exclude_unset=True))

        @api.delete("/highlights/{highlight_id}", status_code=204)
        def delete_highlight(highlight_id: int):
            lib.delete_highlight(highlight_id)

        @api.get("/search")
        def search(q: str, folder: int | None = None, document: int | None = None, limit: Annotated[int, Query(ge=1, le=50)] = 8):
            return {"results": self.search.run([q], scoped(document, folder), limit).passages}

    def _chat(self, api: APIRouter):
        chat = self.chat

        @api.get("/threads")
        def threads(document: int | None = None, folder: int | None = None):
            return chat.threads(scoped(document, folder))

        @api.post("/threads", status_code=201)
        def add_thread(body: ThreadIn):
            return chat.add(scoped(body.document, body.folder))

        @api.get("/threads/{thread_id}")
        def thread(thread_id: int):
            return chat.thread(thread_id)

        @api.delete("/threads/{thread_id}", status_code=204)
        def delete_thread(thread_id: int):
            chat.delete(thread_id)

        @api.post("/threads/{thread_id}/messages")
        def ask(thread_id: int, body: QuestionIn):
            return Lines(chat.ask(thread_id, body.text))

        @api.post("/threads/{thread_id}/stop", status_code=204)
        def stop(thread_id: int):
            chat.stop(thread_id)

        @api.post("/threads/{thread_id}/summary")
        def summarise(thread_id: int, body: SummaryIn):
            return Lines(chat.summarise(thread_id, body.first, body.last, body.language))
