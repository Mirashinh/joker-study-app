"""Images and files of the notes, stored by hash. The same file is kept only once."""
import hashlib
import os
import re
import shutil
from pathlib import Path
from typing import BinaryIO
from urllib.parse import quote

from fastapi import HTTPException
from fastapi.responses import FileResponse

SHA = re.compile(r"[0-9a-f]{64}")
# Only these types are displayed in the app. Everything else is downloaded, unable to run.
SHOWN = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif",
    ".pdf": "application/pdf",
    ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
    ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg",
}
LOCKED = "sandbox; default-src 'none'; style-src 'unsafe-inline'"


class Files:
    def __init__(self, ctx, store):
        self.ctx, self.store = ctx, store

    @property
    def folder(self) -> Path:
        path = self.ctx.data_dir / "files"
        path.mkdir(exist_ok=True)
        return path

    @staticmethod
    def url(sha: str, name: str) -> str:
        return f"/api/notes/files/{sha}/{quote(name, safe='')}"

    def add(self, source: BinaryIO, name: str) -> dict:
        name = re.sub(r"[/\\\x00-\x1f]", "_", name).strip()[-180:] or "fichier"
        digest, size = hashlib.sha256(), 0
        source.seek(0)
        while chunk := source.read(1 << 20):
            digest.update(chunk)
            size += len(chunk)
        if not size:
            raise HTTPException(400, f"“{name}” is empty: it was not added.")
        sha = digest.hexdigest()
        with self.ctx.lock:
            path = self.folder / sha
            if not path.exists():
                part = path.with_name(f"{sha}.part")
                try:
                    source.seek(0)
                    with part.open("wb") as out:
                        shutil.copyfileobj(source, out)
                    os.replace(part, path)
                except OSError as e:
                    raise HTTPException(507, f"“{name}” could not be saved: {e.strerror}.") from e
                finally:
                    part.unlink(missing_ok=True)
            with self.store.connect() as db:
                db.execute("INSERT OR IGNORE INTO files VALUES (?, ?, ?, ?)", (sha, name, size, self.ctx.now().isoformat()))
        return {"url": self.url(sha, name), "name": name, "size": size}

    def path(self, sha: str) -> Path | None:
        path = self.folder / sha
        return path if SHA.fullmatch(sha) and path.is_file() else None

    def serve(self, sha: str, name: str) -> FileResponse:
        path = self.path(sha)
        if not path:
            raise HTTPException(404, "File not found.")
        suffix = Path(name).suffix.lower()
        headers = {"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=31536000, immutable"}
        kind = SHOWN.get(suffix)
        if not kind:
            headers["Content-Security-Policy"] = LOCKED
        return FileResponse(path, media_type=kind or ("image/svg+xml" if suffix == ".svg" else "application/octet-stream"),
                            filename=name or "fichier", headers=headers,
                            content_disposition_type="inline" if kind else "attachment")
