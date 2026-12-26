"""Import of Markdown files or an Obsidian folder. The originals are only read."""
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import PurePosixPath
from typing import BinaryIO

from fastapi import HTTPException

from . import blocks, pages
from .markdown_in import Issue, block, parse, plain

NOTES = {".md", ".markdown"}
ATTACHED = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".pdf", ".mp4", ".webm", ".mov", ".mp3", ".m4a", ".wav", ".ogg",
            ".txt", ".csv", ".docx", ".xlsx", ".pptx", ".zip", ".ipynb", ".tex"}
MAX_NOTE = 20 * 1024 * 1024
MAX_LISTED = 400


def key(path: str) -> str:
    return unicodedata.normalize("NFC", path).casefold()


def natural(path: PurePosixPath) -> list:
    """"Lesson 2" before "Lesson 10"."""
    out, digits = [], ""
    for c in key(str(path)) + "\0":
        if c.isdecimal():
            digits += c
            continue
        if digits:
            out.append((0, int(digits), ""))
            digits = ""
        out.append((1, 0, c))
    return out


class Folder:
    """Find a note or a file the way Obsidian does: by path, else by name, closest first."""

    def __init__(self, notes: list[PurePosixPath], others: dict[PurePosixPath, BinaryIO], files):
        self.files = files
        self.others = others
        self.stored: dict[PurePosixPath, dict] = {}
        self.failed: dict[PurePosixPath, str] = {}
        self.here = PurePosixPath()
        self.note_names = self.names((p.with_suffix(""), p) for p in notes)
        self.file_names = self.names((p, p) for p in others)

    @staticmethod
    def names(items) -> dict[str, list[tuple[str, PurePosixPath]]]:
        out = defaultdict(list)
        for name, path in items:
            out[key(name.name)].append((key(str(name)), path))
        return out

    def find(self, names: dict, target: str) -> PurePosixPath | None:
        parts = [p for p in PurePosixPath(target.strip()).parts if p not in (".", "..", "/")]
        if not parts:
            return None
        wanted = key("/".join(parts))
        found = [p for full, p in names.get(key(parts[-1]), []) if full == wanted or full.endswith("/" + wanted)]
        # From closest to furthest: same folder, then shortest path.
        return min(found, key=lambda p: (p.parent != self.here, len(p.parts), str(p)), default=None)

    def page(self, target: str) -> PurePosixPath | None:
        stem = target.strip()
        for suffix in NOTES:
            stem = stem.removesuffix(suffix)
        return self.find(self.note_names, stem)

    def file(self, target: str) -> dict | None:
        path = self.find(self.file_names, target)
        if path is None:
            return None
        if path not in self.stored and path not in self.failed:
            try:
                self.stored[path] = self.files.add(self.others[path], path.name)
            except HTTPException as e:
                self.failed[path] = e.detail
        return self.stored.get(path)


class Numbered:
    """The converter expects page numbers; they are provisional (negative) before saving."""

    def __init__(self, folder: Folder, numbers: dict[PurePosixPath, int]):
        self.folder, self.numbers = folder, numbers

    def page(self, target: str) -> int | None:
        path = self.folder.page(target)
        return self.numbers[path] if path is not None else None

    def file(self, target: str) -> dict | None:
        return self.folder.file(target)


def run(store, files, now: datetime, sources: list[tuple[str, BinaryIO]], parent_id: int | None) -> dict:
    notes: dict[PurePosixPath, BinaryIO] = {}
    others: dict[PurePosixPath, BinaryIO] = {}
    issues: list[tuple[str, Issue]] = []
    ignored = 0
    for raw, stream in sources:
        path = PurePosixPath(unicodedata.normalize("NFC", raw).replace("\\", "/").lstrip("/"))
        if any(part.startswith(".") for part in path.parts):
            ignored += 1  # Obsidian settings, .DS_Store
        elif path.suffix.lower() in NOTES:
            notes[path] = stream
        else:
            others[path] = stream
    if not notes:
        raise HTTPException(400, "No Markdown (.md) file to import here.")
    if parent_id is not None:
        with store.connect() as db:
            pages.alive(db, parent_id)

    order = sorted(notes, key=natural)
    numbers = {p: -n for n, p in enumerate(order, 1)}
    folder = Folder(order, others, files)
    contents: dict[PurePosixPath, list[dict]] = {}
    for path in order:
        text = read(notes[path], path, issues)
        folder.here = path.parent
        parsed = parse(text, Numbered(folder, numbers))
        contents[path] = parsed.blocks
        issues += [(str(path), i) for i in parsed.issues]
    for path in sorted(others, key=natural):
        if path in folder.failed:
            issues.append((str(path), Issue("file", 0, folder.failed[path])))
        elif path not in folder.stored:
            kind = "unused file" if path.suffix.lower() in ATTACHED else "unsupported format"
            issues.append((str(path), Issue(kind, 0, path.name)))

    single = len(order) == 1 and len(order[0].parts) == 1 and not others
    with store.connect() as db:
        root, ids = save(db, now.isoformat(), order, contents, numbers, parent_id, single, now)
        if not single:
            content = report(issues, len(order), len(folder.stored), ignored, {str(p): ids[p] for p in order})
            db.execute("UPDATE pages SET content = ? WHERE id = ?", (pages.dump(content), root))
            pages.index(db, root)
            pages.index_links(db, root, content)
    return {"id": root, "pages": len(order), "files": len(folder.stored), "ignored": ignored,
            "issues": [{"path": p, "kind": i.kind, "line": i.line, "text": i.text} for p, i in issues[:MAX_LISTED]],
            "issue_count": len(issues), "kinds": Counter(i.kind for _, i in issues)}


def read(stream: BinaryIO, path: PurePosixPath, issues: list) -> str:
    stream.seek(0)
    data = stream.read(MAX_NOTE + 1)
    if len(data) > MAX_NOTE:
        issues.append((str(path), Issue("too long", 0, "File over 20 MB: only the beginning is imported.")))
        data = data[:MAX_NOTE]
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        issues.append((str(path), Issue("encoding", 0, "The file is not in UTF-8: read as Latin-1, check the accents.")))
        return data.decode("latin-1")


def save(db, at: str, order, contents, numbers, parent_id, single, now) -> tuple[int, dict]:
    """Create the pages, then their content once every number is known."""
    ids: dict[PurePosixPath, int] = {}
    folders: dict[PurePosixPath, int | None] = {}
    if single:
        ids[order[0]] = pages.create(db, at, parent_id=parent_id, title=order[0].stem)
        root = ids[order[0]]
    else:
        # A dropped folder gives its name to the page that holds everything.
        tops = {p.parts[0] for p in order if len(p.parts) > 1}
        whole = len(tops) == 1 and all(len(p.parts) > 1 for p in order)
        name = tops.pop() if whole else f"Import of {now.astimezone():%d/%m/%Y}"
        root = pages.create(db, at, parent_id=parent_id, title=name)
        folders[PurePosixPath(name) if whole else PurePosixPath()] = root
        folders.setdefault(PurePosixPath(), root)

        def ensure(path: PurePosixPath) -> int:
            if path not in folders:
                folders[path] = pages.create(db, at, parent_id=ensure(path.parent), title=path.name)
            found = folders[path]
            assert found is not None
            return found
        for path in order:
            # "Algebra/Algebra.md" is the page of the folder itself.
            if key(path.stem) == key(path.parent.name) and folders.get(path.parent) != root and path.parent.name:
                ids[path] = ensure(path.parent)
            else:
                ids[path] = pages.create(db, at, parent_id=ensure(path.parent), title=path.stem)
    real = {numbers[p]: ids[p] for p in order}
    for path in order:
        blocks.relink(contents[path], real)
        db.execute("UPDATE pages SET content = ? WHERE id = ?", (pages.dump(contents[path]), ids[path]))
        pages.index(db, ids[path])
        pages.index_links(db, ids[path], contents[path])
    return root, ids


EXPLAIN = {
    "link": "Link to a missing page, kept as text", "file": "File not found, kept as text",
    "image": "Image inside a heading, a table or a link, kept as text",
    "online image": "Image left on the Internet, not copied here", "anchor": "Link to a precise passage: it opens the whole page",
    "embed": "Embedded note, turned into a link", "fold": "Foldable callout, shown open",
    "properties": "Note properties, kept in a code block", "tag": "Tags, kept as text",
    "comment": "Comment, kept as visible text", "footnote": "Footnote, kept as text",
    "HTML": "HTML, kept as text", "checkbox": "Special checkbox, kept as text",
    "unknown callout type": "Unknown callout type, shown in grey", "unclosed equation": "Equation without an end",
    "unused file": "File that no note uses, not imported", "unsupported format": "Unsupported format, not imported",
    "encoding": "Unusual encoding: check the accents", "too long": "File too long, cut",
}


def report(issues, count: int, stored: int, ignored: int, ids: dict[str, int]) -> list[dict]:
    lines = f"{count} note{'s' * (count > 1)}, {stored} fichier{'s' * (stored > 1)} joint{'s' * (stored > 1)}."
    if ignored:
        lines += f" {ignored} settings file{'s' * (ignored > 1)} ignored."
    out = [block("heading", [plain("Import report")], level=2),
           block("paragraph", [plain(lines + ("" if issues else " Everything was converted."))])]
    by_kind = defaultdict(list)
    for path, issue in issues:
        by_kind[issue.kind].append((path, issue))
    for kind, found in sorted(by_kind.items(), key=lambda x: -len(x[1])):
        items = []
        for path, issue in found[:MAX_LISTED]:
            where = [{"type": "pageLink", "props": {"pageId": ids[path], "label": ""}}] if path in ids else [plain(path)]
            detail = f", line {issue.line}" if issue.line else ""
            text = [plain(f"{detail}: "), plain(issue.text, {"code": True})] if path in ids else []
            items.append(block("bulletListItem", where + text))
        if len(found) > MAX_LISTED:
            items.append(block("bulletListItem", [plain(f"and {len(found) - MAX_LISTED} more")]))
        name = EXPLAIN.get(kind, f"{kind} block, kept as code")
        out.append(block("toggleListItem", [plain(f"{name} ({len(found)})", {"bold": True})], items))
    return out
