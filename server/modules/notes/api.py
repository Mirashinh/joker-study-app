"""Adresses /api/notes/*."""
import json
import re
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import AfterValidator, BaseModel, Field

from . import blocks, databases, exporter, importer, pages
from .files import Files

LOCAL_IMAGE = re.compile(r"/theme/[^/?#]+|/api/notes/files/[0-9a-f]{64}(/[^/?#]*)?")


def check_blocks(value: list[Any]) -> list[Any]:
    if why := blocks.problem(value):
        raise ValueError(why)
    return value


def check_image(value: str) -> str:
    if not LOCAL_IMAGE.fullmatch(value):
        raise ValueError("Unknown image.")
    return value


def check_icon(value: str) -> str:
    return check_image(value) if "/" in value or len(value) > 16 else value


Title = Annotated[str, Field(max_length=2000)]
Content = Annotated[list[Any], AfterValidator(check_blocks)]
Icon = Annotated[str, AfterValidator(check_icon)]


class PageIn(BaseModel):
    title: Title = ""
    parent_id: int | None = None
    kind: Literal["page", "database"] = "page"
    icon: Icon | None = None
    content: Content = []
    subject_id: int | None = None


class PagePatch(BaseModel):
    title: Title | None = None
    icon: Icon | None = None
    cover: Annotated[str, AfterValidator(check_image)] | None = None
    favourite: bool | None = None
    full_width: bool | None = None
    small_text: bool | None = None
    subject_id: int | None = None


class BodyIn(BaseModel):
    rev: int
    title: Title | None = None
    content: Content | None = None
    keep: bool = False  # puts the replaced version in the history


class MoveIn(BaseModel):
    parent_id: int | None = None
    after_id: int | None = None
    first: bool = False


class VersionIn(BaseModel):
    title: Title = ""
    content: Content


Name = Annotated[str, Field(max_length=200)]


class PropertyIn(BaseModel):
    name: Name
    type: str
    config: dict[str, Any] = {}


class PropertyPatch(BaseModel):
    name: Name | None = None
    type: str | None = None
    config: dict[str, Any] | None = None
    force: bool = False


class ViewPatch(BaseModel):
    name: Name | None = None
    type: str | None = None
    config: dict[str, Any] | None = None


class OrderIn(BaseModel):
    ids: list[str]


class RowIn(BaseModel):
    title: Title = ""
    props: dict[str, Any] = {}
    template_id: int | None = None
    is_template: bool = False


class RowsIn(BaseModel):
    rows: Annotated[list[RowIn], Field(max_length=10_000)]


class ValuesIn(BaseModel):
    values: dict[str, Any]


def build_router(ctx, store) -> APIRouter:
    router = APIRouter()
    files = Files(ctx, store)
    now = ctx.now

    @router.get("/tree")
    def tree():
        with store.connect() as db:
            return pages.tree(db)

    @router.get("/titles")
    def titles(ids: str):
        wanted = [int(i) for i in ids.split(",") if i.isdecimal()][:500]
        with store.connect() as db:
            return pages.titles(db, wanted)

    @router.get("/recent")
    def recent(limit: Annotated[int, Query(ge=1, le=100)] = 8):
        with store.connect() as db:
            return pages.recent(db, limit)

    @router.get("/search")
    def search(q: str = "", limit: Annotated[int, Query(ge=1, le=100)] = 20):
        with store.connect() as db:
            return [{k: v for k, v in hit.items() if k != "text"} for hit in pages.search(db, q, limit)]

    # --- pages

    @router.post("/pages", status_code=201)
    def add(body: PageIn):
        with store.connect() as db:
            page_id = pages.create(db, now().isoformat(), **body.model_dump())
            if body.kind == "database":
                databases.seed(db, page_id)
            return pages.full(db, page_id)

    @router.get("/pages/{page_id}")
    def read(page_id: int):
        with store.connect() as db:
            return pages.full(db, page_id)

    @router.patch("/pages/{page_id}", status_code=204)
    def change(page_id: int, body: PagePatch):
        values = body.model_dump(exclude_unset=True)
        for key in ("title", *pages.FLAGS):  # empty means "unchanged" for what cannot be empty
            if key in values and values[key] is None:
                del values[key]
        with store.connect() as db:
            pages.change(db, page_id, now().isoformat(), values)

    @router.put("/pages/{page_id}/body")
    def write(page_id: int, body: BodyIn):
        with store.connect() as db:
            return pages.write(db, page_id, now(), body.rev, body.title, body.content, body.keep)

    @router.post("/pages/{page_id}/move", status_code=204)
    def move(page_id: int, body: MoveIn):
        with store.connect() as db:
            pages.move(db, page_id, body.parent_id, body.after_id, body.first)

    @router.post("/pages/{page_id}/duplicate", status_code=201)
    def duplicate(page_id: int):
        with store.connect() as db:
            return {"id": pages.duplicate(db, page_id, now().isoformat())}

    # --- trash

    @router.delete("/pages/{page_id}", status_code=204)
    def trash(page_id: int):
        with store.connect() as db:
            pages.trash(db, page_id, now().isoformat())

    @router.get("/trash")
    def trashed():
        with store.connect() as db:
            return pages.trashed(db)

    @router.post("/pages/{page_id}/restore", status_code=204)
    def restore(page_id: int):
        with store.connect() as db:
            pages.restore(db, page_id)

    @router.delete("/trash/{page_id}", status_code=204)
    def erase(page_id: int):
        with store.connect() as db:
            pages.erase(db, page_id)

    # --- history

    @router.get("/pages/{page_id}/versions")
    def versions(page_id: int):
        with store.connect() as db:
            return pages.versions(db, page_id)

    @router.post("/pages/{page_id}/versions", status_code=204)
    def keep_version(page_id: int, body: VersionIn):
        """Keep a text set aside during a conflict between two tabs."""
        with store.connect() as db:
            pages.row(db, page_id)
            pages.snapshot(db, page_id, now(), body.title, pages.dump(body.content))

    @router.get("/versions/{version_id}")
    def version(version_id: int):
        with store.connect() as db:
            return pages.version(db, version_id)

    @router.post("/versions/{version_id}/restore")
    def restore_version(version_id: int):
        with store.connect() as db:
            v = pages.version(db, version_id)
            page = pages.alive(db, v["page_id"])
            return pages.write(db, page["id"], now(), page["rev"], v["title"], v["content"], keep=True)

    # --- files

    @router.post("/files", status_code=201)
    def upload(file: UploadFile):
        return files.add(file.file, file.filename or "fichier")

    @router.get("/files/{sha}/{name}")
    def download(sha: str, name: str):
        return files.serve(sha, name)

    # --- Markdown

    @router.post("/import", status_code=201)
    async def import_files(request: Request):
        async with request.form(max_files=50_000, max_fields=10, max_part_size=64 * 1024 * 1024) as form:
            try:
                paths = json.loads(str(form.get("paths") or "[]"))
                parent_id = int(str(form.get("parent_id"))) if form.get("parent_id") else None
            except ValueError:
                raise HTTPException(400, "The upload is incomplete: start the import again.") from None
            sent = form.getlist("files")
            if len(paths) != len(sent):
                raise HTTPException(400, "The upload is incomplete: start the import again.")
            sources = [(str(p), f.file) for p, f in zip(paths, sent) if not isinstance(f, str)]
            return await run_in_threadpool(importer.run, store, files, now(), sources, parent_id)

    @router.get("/pages/{page_id}/markdown")
    def markdown(page_id: int):
        with store.connect() as db:
            title, text, _ = exporter.page(db, page_id, files)
        return {"title": title, "text": text}

    @router.get("/pages/{page_id}/export")
    def export(page_id: int):
        with store.connect() as db:
            title, text, attached = exporter.page(db, page_id, files)
        return exporter.download(title, text, attached)

    # --- databases

    @router.get("/database-options")
    def database_options():
        with store.connect() as db:
            return [dict(r) for r in db.execute(
                "SELECT id, title FROM pages WHERE kind = 'database' AND trash_root IS NULL ORDER BY title, id"
            )]

    @router.get("/databases/{database_id}/properties")
    def properties(database_id: int):
        with store.connect() as db:
            databases.database(db, database_id)
            return databases.items(db, "properties", database_id)

    @router.get("/databases/{database_id}/rows")
    def row_options(database_id: int):
        with store.connect() as db:
            databases.database(db, database_id)
            return [dict(r) for r in db.execute(
                "SELECT id, title FROM pages WHERE parent_id = ? AND trash_root IS NULL AND is_template = 0 "
                "ORDER BY title, id", (database_id,)
            )]

    @router.get("/databases/{database_id}")
    def read_database(database_id: int):
        with store.connect() as db:
            return databases.read(db, database_id)

    @router.post("/databases/{database_id}/properties", status_code=201)
    def add_property(database_id: int, body: PropertyIn):
        with store.connect() as db:
            return {"id": databases.add_property(db, database_id, body.name, body.type, body.config)}

    @router.put("/databases/{database_id}/properties/order", status_code=204)
    def order_properties(database_id: int, body: OrderIn):
        with store.connect() as db:
            databases.order(db, "properties", database_id, body.ids)

    @router.patch("/properties/{property_id}", status_code=204)
    def change_property(property_id: str, body: PropertyPatch):
        with store.connect() as db:
            databases.change_property(db, property_id, body.name, body.type, body.config, body.force)

    @router.delete("/properties/{property_id}", status_code=204)
    def delete_property(property_id: str):
        with store.connect() as db:
            databases.delete_property(db, property_id)

    @router.post("/databases/{database_id}/views", status_code=201)
    def add_view(database_id: int, body: PropertyIn):
        with store.connect() as db:
            return {"id": databases.add_view(db, database_id, body.name, body.type, body.config)}

    @router.put("/databases/{database_id}/views/order", status_code=204)
    def order_views(database_id: int, body: OrderIn):
        with store.connect() as db:
            databases.order(db, "views", database_id, body.ids)

    @router.patch("/views/{view_id}", status_code=204)
    def change_view(view_id: str, body: ViewPatch):
        with store.connect() as db:
            databases.change_view(db, view_id, body.name, body.type, body.config)

    @router.delete("/views/{view_id}", status_code=204)
    def delete_view(view_id: str):
        with store.connect() as db:
            databases.delete_view(db, view_id)

    @router.post("/databases/{database_id}/rows", status_code=201)
    def add_row(database_id: int, body: RowIn):
        with store.connect() as db:
            return {"id": databases.add_row(db, now().isoformat(), database_id, body.title, body.props, body.template_id, body.is_template)}

    @router.post("/databases/{database_id}/rows/bulk", status_code=201)
    def add_rows(database_id: int, body: RowsIn):
        with store.connect() as db:
            known = {p["id"]: p for p in databases.items(db, "properties", database_id)}
            return {"ids": [databases.add_row(db, now().isoformat(), database_id, r.title, r.props, known=known) for r in body.rows]}

    @router.patch("/pages/{page_id}/props", status_code=204)
    def set_values(page_id: int, body: ValuesIn):
        with store.connect() as db:
            databases.set_values(db, page_id, now().isoformat(), body.values)

    return router
