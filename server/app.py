import sqlite3
import threading
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from secrets import compare_digest
from typing import Annotated, Callable, Literal
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, StringConstraints

from .ai import AI, OLLAMA, AIUnavailable
from .backup import BackupError, Backups
from .config import ROOT, Config
from .context import Context, ServiceMissing, call, load_modules
from .db import MIGRATIONS, DamagedData, Store

IMAGES = {".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif"}
VIDEOS = {".mp4", ".webm", ".mov"}
LOCAL_HOSTS = {"127.0.0.1", "localhost"}
TICK_SECONDS = 600

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class SubjectIn(BaseModel):
    name: Name


class SubjectPatch(BaseModel):
    name: Name | None = None
    archived: bool | None = None


class ModelsIn(BaseModel):
    chat_model: str | None = None
    embed_model: str | None = None


class RestoreIn(BaseModel):
    name: str
    source: Literal["local", "drive"]


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def open_data(cfg: Config, now: Callable[[], datetime], migrations: Path) -> tuple[Backups, str | None]:
    """Open the database. An unreadable one is set aside, never deleted."""
    def before(store: Store):
        Backups(cfg, store, now).create("avant-migration")
    notice = None
    try:
        store = Store(cfg, migrations, before)
    except DamagedData:
        aside = cfg.data_dir.with_name(f"data-abimee-{now():%Y%m%dT%H%M%S}")
        cfg.data_dir.rename(aside)
        store = Store(cfg, migrations, before)
        notice = f"Your data could not be read: it was set aside in “{aside.name}”. " \
                 "Restore a backup below."
    return Backups(cfg, store, now), notice


def create_app(cfg: Config, now: Callable[[], datetime] = utc_now, dev_origins: tuple[str, ...] = (),
               migrations: Path = MIGRATIONS, modules_package: str = "server.modules",
               only: set[str] | None = None, ollama_url: str = OLLAMA,
               ai_factory: Callable[[Store], AI] | None = None, desktop_session: str | None = None) -> FastAPI:
    backups, notice = open_data(cfg, now, migrations)
    store, state, stop = backups.store, {"notice": notice}, threading.Event()
    ai, services = ai_factory(store) if ai_factory else AI(store, ollama_url), {}
    loaded = load_modules(modules_package, lambda id: Context(id, cfg, now, store.lock, ai, backups, services), only)
    backups.holders += [m for m in loaded.modules.values() if hasattr(m, "pause")]

    def tick():
        if not state["notice"]:  # do not back up an empty database in place of the real data
            backups.tick()

    def loop():
        while not stop.wait(TICK_SECONDS):
            tick()

    @asynccontextmanager
    async def lifespan(_):
        tick()
        threading.Thread(target=loop, daemon=True).start()
        yield
        stop.set()

    app = FastAPI(title="Joker Study app", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    app.state.ai, app.state.services = ai, services
    app.state.call = lambda name, *a, **kw: call(services, name, *a, **kw)

    @app.exception_handler(AIUnavailable)
    async def ai_down(_, e: AIUnavailable):
        return JSONResponse({"detail": str(e)}, 503)

    @app.exception_handler(ServiceMissing)
    async def service_missing(_, e: ServiceMissing):
        return JSONResponse({"detail": str(e)}, 503)

    for module_id, module in loaded.modules.items():
        app.include_router(module.router, prefix=f"/api/{module_id}")

    @app.middleware("http")
    async def only_this_app(request: Request, call_next):
        """Reject other sites open in the browser (foreign origin or host name)."""
        host = request.headers.get("host", "")
        origin = request.headers.get("origin")
        if urlsplit(f"//{host}").hostname not in LOCAL_HOSTS \
                or (origin and origin != f"http://{host}" and origin not in dev_origins):
            return JSONResponse({"detail": "Access denied."}, 403)
        if not desktop_session:
            return await call_next(request)
        token = request.cookies.get("joker_desktop", "")
        has_cookie = compare_digest(token.encode(), desktop_session.encode())
        bootstrap = request.method == "GET" and request.url.path == "/"
        header = request.headers.get("x-joker-desktop-session", "")
        if not has_cookie and not (bootstrap and compare_digest(header.encode(), desktop_session.encode())):
            return JSONResponse({"detail": "Open Joker Study from Applications."}, 403)
        response = await call_next(request)
        if not has_cookie:
            response.set_cookie("joker_desktop", desktop_session, httponly=True, samesite="strict")
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/api/health")
    def health():
        return {"app": "joker-study", "modules": sorted(loaded.modules), "broken": loaded.broken}

    # --- local model

    @app.get("/api/ai")
    def ai_status():
        return ai.status()

    @app.put("/api/ai")
    def ai_choose(body: ModelsIn):
        try:
            ai.choose(chat_model=body.chat_model, embed_model=body.embed_model)
        except AIUnavailable as e:
            raise HTTPException(400, str(e))
        return ai.status()

    # --- subjects

    @app.get("/api/subjects")
    def subjects():
        with store.connect() as db:
            return [dict(r) for r in db.execute(
                "SELECT id, name FROM subjects WHERE archived = 0 ORDER BY name COLLATE NOCASE")]

    @app.post("/api/subjects", status_code=201)
    def add_subject(body: SubjectIn):
        try:
            with store.connect() as db:
                cur = db.execute("INSERT INTO subjects(name) VALUES (?)", (body.name,))
                return {"id": cur.lastrowid, "name": body.name}
        except sqlite3.IntegrityError:
            raise HTTPException(409, "This subject already exists.")

    @app.patch("/api/subjects/{subject_id}")
    def edit_subject(subject_id: int, body: SubjectPatch):
        try:
            with store.connect() as db:
                row = db.execute(
                    "UPDATE subjects SET name = coalesce(?, name), archived = coalesce(?, archived) "
                    "WHERE id = ? RETURNING id, name", (body.name, body.archived, subject_id)).fetchone()
        except sqlite3.IntegrityError:
            raise HTTPException(409, "This subject already exists.")
        if not row:
            raise HTTPException(404, "Subject not found.")
        return dict(row)

    # --- backups

    @app.get("/api/backups")
    def backup_status():
        status = backups.status()
        return {**status, "error": state["notice"] or status["error"]}

    @app.post("/api/backups", status_code=201)
    def backup_now():
        try:
            return {"name": backups.create().name}
        except (OSError, sqlite3.Error, BackupError) as e:
            raise HTTPException(500, f"Backup failed: {e}")

    @app.post("/api/backups/restore")
    def restore(body: RestoreIn):
        try:
            saved = backups.restore(body.name, body.source)
        except BackupError as e:
            raise HTTPException(400, str(e))
        except (OSError, sqlite3.Error) as e:
            raise HTTPException(500, f"Restore failed, your data has not changed: {e}")
        state["notice"] = None
        return {"previous": saved, "restart": bool(loaded.broken)}

    # --- theme pictures and videos

    def theme_files() -> dict[str, Path]:
        def assets(folder: Path | None) -> list[Path]:
            if not folder or not folder.is_dir():
                return []
            return [p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in IMAGES | VIDEOS]

        personal = assets(cfg.theme_dir)
        overridden = {file.stem for file in personal}
        bundled = (file for file in assets(cfg.theme_defaults) if file.stem not in overridden)
        return {file.name: file for file in (*bundled, *personal)}

    @app.get("/api/theme")
    def theme():
        return sorted(theme_files())

    @app.get("/theme/{name}")
    def theme_file(name: str):
        file = theme_files().get(name)
        if file is None:
            raise HTTPException(404, "File not found.")
        return FileResponse(file)

    @app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
    def unknown(path: str):
        raise HTTPException(404, "This action does not exist, or its module is not available.")

    dist = ROOT / "web" / "dist"
    if dist.is_dir():
        app.mount("/", StaticFiles(directory=dist, html=True))
    return app
