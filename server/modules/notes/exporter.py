"""Export a page as Markdown, with its images in a .zip if there are any."""
import io
import json
import re
import zipfile
from pathlib import Path, PurePosixPath
from sqlite3 import Connection
from urllib.parse import quote, unquote

from fastapi import Response

from . import blocks, databases, pages
from .markdown_out import escape, grid, render

LOCAL = re.compile(r"/api/notes/files/([0-9a-f]{64})(?:/(.*))?$")


def page(db: Connection, page_id: int, files) -> tuple[str, str, dict[str, Path]]:
    """Title, text and attached files: {name in the export: path}."""
    p = pages.row(db, page_id)
    content = json.loads(p["content"])
    attached: dict[str, Path] = {}
    names: dict[str, str] = {}

    def file(url: str, name: str) -> str:
        m = LOCAL.match(url)
        path = files.path(m[1]) if m else None
        if not m or not path:
            return url
        if url not in names:
            base = PurePosixPath(unquote(m[2] or name))
            candidate, n = base.name, 2
            while candidate in attached and attached[candidate] != path:
                candidate, n = f"{base.stem} {n}{base.suffix}", n + 1
            names[url], attached[candidate] = f"fichiers/{candidate}", path
        return names[url]
    known = {t["id"]: t["title"] for t in pages.titles(db, list(blocks.linked_pages(content))[:30_000])}
    text = render(content, known, file).lstrip("\n") if p["kind"] == "page" else table(db, page_id)
    return p["title"] or "Untitled", text, {f"fichiers/{k}": v for k, v in attached.items()}


def table(db: Connection, database_id: int) -> str:
    d = databases.read(db, database_id)
    shown = [p for p in d["properties"]]

    def cell(row: dict, p: dict) -> str:
        if p["type"] == "unique_id":
            prefix = p["config"].get("prefix")
            return f"{prefix}-{row['serial']}" if prefix else str(row["serial"])
        if p["type"] in ("created_time", "edited_time"):
            return row["created_at" if p["type"] == "created_time" else "updated_at"][:16].replace("T", " ")
        value = row["props"].get(p["id"])
        return "" if value is None else databases.as_text(p["type"], p["config"], value)
    rows = [["Name", *[p["name"] for p in shown]], *[[r["title"], *[cell(r, p) for p in shown]] for r in d["rows"]]]
    return grid([[escape(c).replace("|", "\\|").replace("\n", "<br>") for c in r] for r in rows]) + "\n"


def download(title: str, text: str, attached: dict[str, Path]) -> Response:
    name = re.sub(r'[/\\:*?"<>|\x00-\x1f]', "-", title).strip(" .")[:120] or "note"
    if not attached:
        body, kind, name = text.encode(), "text/markdown; charset=utf-8", f"{name}.md"
    else:
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr(f"{name}.md", text)
            for inside, path in attached.items():
                z.write(path, inside)
        body, kind, name = buffer.getvalue(), "application/zip", f"{name}.zip"
    return Response(body, media_type=kind, headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"})
