"""Pages, tree, links, search, trash and history. Each function receives an open transaction."""
import json
import re
from datetime import datetime, timedelta
from sqlite3 import Connection, Row

from fastapi import HTTPException

from . import blocks

SNAPSHOT_EVERY = timedelta(minutes=10)
KEEP_ALL = timedelta(days=7)
LOST = 500  # characters: a large deletion is kept in the history without waiting

FLAGS = ("favourite", "full_width", "small_text", "is_template")
SUBTREE = "WITH RECURSIVE sub(id) AS (SELECT ? UNION ALL SELECT p.id FROM pages p JOIN sub ON p.parent_id = sub.id) "


def missing(what: str = "This page no longer exists.") -> HTTPException:
    return HTTPException(404, what)


def dump(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def row(db: Connection, page_id: int) -> Row:
    found = db.execute("SELECT * FROM pages WHERE id = ?", (page_id,)).fetchone()
    if not found:
        raise missing()
    return found


def alive(db: Connection, page_id: int) -> Row:
    found = row(db, page_id)
    if found["trash_root"]:
        raise missing("This page is in the trash.")
    return found


def brief(r: Row) -> dict:
    return {"id": r["id"], "title": r["title"], "icon": r["icon"], "kind": r["kind"]}


def index(db: Connection, page_id: int) -> None:
    """Update the search index for a page."""
    p = row(db, page_id)
    body = blocks.text(json.loads(p["content"]))
    values = [v for v in json.loads(p["props"]).values() if isinstance(v, str)]
    db.execute("DELETE FROM pages_fts WHERE rowid = ?", (page_id,))
    db.execute("INSERT INTO pages_fts(rowid, title, body) VALUES (?, ?, ?)",
               (page_id, p["title"], "\n".join([body, *values])))


def index_links(db: Connection, page_id: int, content: list) -> None:
    db.execute("DELETE FROM links WHERE src = ?", (page_id,))
    db.executemany("INSERT INTO links VALUES (?, ?)", [(page_id, d) for d in blocks.linked_pages(content) if d != page_id])


# --- reading ------------------------------------------------------------

def tree(db: Connection) -> list[dict]:
    """Sidebar pages. Database items are not there: the database shows them."""
    rows = db.execute("""
        WITH RECURSIVE t(id, kind) AS (
          SELECT id, kind FROM pages WHERE parent_id IS NULL AND trash_root IS NULL
          UNION ALL
          SELECT p.id, p.kind FROM pages p JOIN t ON p.parent_id = t.id WHERE t.kind = 'page' AND p.trash_root IS NULL)
        SELECT p.id, p.parent_id, p.kind, p.title, p.icon, p.favourite FROM pages p JOIN t USING (id)
        ORDER BY p.position, p.id""")
    listed = [{**dict(r), "favourite": bool(r["favourite"])} for r in rows]
    # A database row marked as favourite stays reachable from the sidebar.
    known = {p["id"] for p in listed}
    extra = db.execute("SELECT id, kind, title, icon FROM pages WHERE favourite = 1 AND trash_root IS NULL ORDER BY title")
    return listed + [{**dict(r), "parent_id": -1, "favourite": True} for r in extra if r["id"] not in known]


def path(db: Connection, page_id: int) -> list[dict]:
    rows = db.execute("""
        WITH RECURSIVE up(id, parent_id, depth) AS (
          SELECT id, parent_id, 0 FROM pages WHERE id = ?
          UNION ALL SELECT p.id, p.parent_id, up.depth + 1 FROM pages p JOIN up ON p.id = up.parent_id)
        SELECT p.id, p.title, p.icon, p.kind FROM up JOIN pages p USING (id) WHERE depth > 0 ORDER BY depth DESC""",
                      (page_id,))
    return [dict(r) for r in rows]


def full(db: Connection, page_id: int) -> dict:
    p = dict(row(db, page_id))
    for flag in FLAGS:
        p[flag] = bool(p[flag])
    p["content"], p["props"] = json.loads(p["content"]), json.loads(p["props"])
    p["trashed"] = p.pop("trash_root") is not None
    del p["next_serial"], p["position"]
    p["path"] = path(db, page_id)
    p["children"] = [] if p["kind"] == "database" else [brief(r) for r in db.execute(
        "SELECT id, title, icon, kind FROM pages WHERE parent_id = ? AND trash_root IS NULL ORDER BY position, id", (page_id,))]
    p["backlinks"] = [brief(r) for r in db.execute(
        "SELECT p.id, p.title, p.icon, p.kind FROM links l JOIN pages p ON p.id = l.src "
        "WHERE l.dst = ? AND p.trash_root IS NULL ORDER BY p.updated_at DESC", (page_id,))]
    return p


def titles(db: Connection, ids: list[int]) -> list[dict]:
    marks = ",".join("?" * len(ids))
    rows = db.execute(f"SELECT id, title, icon, kind, trash_root FROM pages WHERE id IN ({marks}) ORDER BY id", ids)
    return [{**brief(r), "trashed": r["trash_root"] is not None} for r in rows]


def recent(db: Connection, limit: int) -> list[dict]:
    rows = db.execute("SELECT id, title, icon, kind, updated_at FROM pages WHERE trash_root IS NULL AND is_template = 0 "
                      "ORDER BY updated_at DESC, id DESC LIMIT ?", (limit,))
    return [dict(r) for r in rows]


def search(db: Connection, query: str, limit: int) -> list[dict]:
    words = re.findall(r"\w+", query)
    if not words or limit <= 0:
        return []
    match = " ".join(f'"{w}"*' for w in words)
    rows = db.execute("""
        SELECT p.id, p.title, p.icon, p.kind, pages_fts.body AS text, up.title AS parent,
               snippet(pages_fts, 1, char(2), char(3), '…', 18) AS snippet
        FROM pages_fts JOIN pages p ON p.id = pages_fts.rowid LEFT JOIN pages up ON up.id = p.parent_id
        WHERE pages_fts MATCH ? AND p.trash_root IS NULL AND p.is_template = 0
        ORDER BY bm25(pages_fts, 10, 1), p.updated_at DESC LIMIT ?""", (match, limit))
    return [dict(r) for r in rows]


# --- writing ------------------------------------------------------------

def parent_row(db: Connection, parent_id: int | None) -> Row | None:
    return alive(db, parent_id) if parent_id is not None else None


def take_serial(db: Connection, database_id: int) -> int:
    return db.execute("UPDATE pages SET next_serial = next_serial + 1 WHERE id = ? RETURNING next_serial - 1",
                      (database_id,)).fetchone()[0]


def create(db: Connection, at: str, *, parent_id: int | None = None, kind: str = "page", title: str = "",
           icon: str | None = None, content: list | None = None, props: dict | None = None,
           is_template: bool = False, subject_id: int | None = None) -> int:
    parent = parent_row(db, parent_id)
    in_database = parent is not None and parent["kind"] == "database"
    if in_database and kind == "database":
        raise HTTPException(400, "A database cannot be an item of another database.")
    serial = take_serial(db, parent_id) if in_database and not is_template else None
    position = db.execute("SELECT coalesce(max(position), -1) + 1 FROM pages WHERE parent_id IS ?", (parent_id,)).fetchone()[0]
    content = content or []
    page_id = db.execute(
        "INSERT INTO pages(parent_id, kind, title, icon, position, content, props, serial, is_template, subject_id, created_at, "
        "updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (parent_id, kind, title, icon, position, dump(content), dump(props or {}), serial, is_template, subject_id, at, at)).lastrowid
    assert page_id
    index(db, page_id)
    index_links(db, page_id, content)
    return page_id


def change(db: Connection, page_id: int, at: str, values: dict) -> None:
    """Page settings. The revision number only protects the text: it does not move."""
    alive(db, page_id)
    if not values:
        return
    db.execute(f"UPDATE pages SET {', '.join(f'{k} = ?' for k in values)} WHERE id = ?", (*values.values(), page_id))
    if "title" in values:
        db.execute("UPDATE pages SET updated_at = ? WHERE id = ?", (at, page_id))
        index(db, page_id)


def write(db: Connection, page_id: int, now: datetime, rev: int, title: str | None, content: list | None,
          keep: bool = False) -> dict:
    p = row(db, page_id)
    if p["trash_root"]:
        raise HTTPException(409, "This page is in the trash: restore it before editing it.")
    if p["rev"] != rev:
        raise HTTPException(409, "This page was edited elsewhere. Choose the version to keep.")
    if content is not None:
        new = dump(content)
        if new != p["content"]:
            last = db.execute("SELECT at FROM versions WHERE page_id = ? ORDER BY id DESC LIMIT 1", (page_id,)).fetchone()
            since = datetime.fromisoformat(last["at"] if last else p["created_at"])
            shrunk = len(p["content"]) > LOST and len(new) < len(p["content"]) / 2
            if keep or shrunk or now - since >= SNAPSHOT_EVERY:
                snapshot(db, page_id, now, p["title"], p["content"])
        db.execute("UPDATE pages SET content = ? WHERE id = ?", (new, page_id))
        index_links(db, page_id, content)
    db.execute("UPDATE pages SET rev = rev + 1, title = coalesce(?, title), updated_at = ? WHERE id = ?",
               (title, now.isoformat(), page_id))
    index(db, page_id)
    return {"rev": rev + 1, "updated_at": now.isoformat()}


def move(db: Connection, page_id: int, parent_id: int | None, after_id: int | None, first: bool) -> None:
    page, parent = alive(db, page_id), parent_row(db, parent_id)
    if parent is not None:
        if page_id == parent_id or page_id in {p["id"] for p in path(db, parent_id)}:
            raise HTTPException(400, "A page cannot go inside itself or one of its subpages.")
        if parent["kind"] == "database" and page["kind"] == "database":
            raise HTTPException(400, "A database cannot be an item of another database.")
        if parent["kind"] == "database" and page["parent_id"] != parent_id:
            db.execute("UPDATE pages SET serial = ? WHERE id = ?", (take_serial(db, parent_id), page_id))
    siblings = [r[0] for r in db.execute(
        "SELECT id FROM pages WHERE parent_id IS ? AND id != ? ORDER BY position, id", (parent_id, page_id))]
    at = 0 if first else siblings.index(after_id) + 1 if after_id in siblings else len(siblings)
    siblings.insert(at, page_id)
    db.execute("UPDATE pages SET parent_id = ? WHERE id = ?", (parent_id, page_id))
    db.executemany("UPDATE pages SET position = ? WHERE id = ?", list(enumerate(siblings)))


def duplicate(db: Connection, page_id: int, at: str) -> int:
    """Copy the page and everything in it. Links between copied pages point to the copies."""
    source = alive(db, page_id)
    rows = db.execute(SUBTREE + "SELECT p.* FROM pages p JOIN sub USING (id) WHERE p.trash_root IS NULL", (page_id,)).fetchall()
    new_ids: dict[int, int] = {}
    for r in rows:  # a parent always comes before its children
        values = {k: r[k] for k in r.keys() if k != "id"}
        values |= {"created_at": at, "updated_at": at, "rev": 1, "favourite": 0}
        if r["id"] == page_id:
            values["title"] = f"{r['title']} (copie)".strip()
            if r["serial"] is not None and not r["is_template"]:
                values["serial"] = take_serial(db, r["parent_id"])
        else:
            values["parent_id"] = new_ids[r["parent_id"]]
        new_ids[r["id"]] = db.execute(
            f"INSERT INTO pages({', '.join(values)}) VALUES ({', '.join('?' * len(values))})", tuple(values.values())).lastrowid
    for old, new in new_ids.items():
        content = json.loads(row(db, new)["content"])
        blocks.relink(content, new_ids)
        db.execute("UPDATE pages SET content = ? WHERE id = ?", (dump(content), new))
        copy_schema(db, old, new, new_ids)
        index_links(db, new, content)
        index(db, new)
    move(db, new_ids[page_id], source["parent_id"], page_id, False)
    return new_ids[page_id]


def copy_schema(db: Connection, old: int, new: int, pages: dict[int, int]) -> None:
    """Redirect copied properties, views and relations to the copied pages and columns."""
    columns = db.execute("SELECT * FROM properties WHERE database_id = ?", (old,)).fetchall()
    views = db.execute("SELECT * FROM views WHERE database_id = ?", (old,)).fetchall()
    if not columns and not views:
        return
    ids = {r["id"]: f"{r['id'].split('-')[0]}-{new}" for r in [*columns, *views]}

    def swap(text: str) -> str:
        return re.sub(r'"([^"\\]+)"', lambda m: f'"{ids.get(m[1], m[1])}"', text)

    targets = set()
    for prop in columns:
        config = json.loads(swap(prop["config"]))
        if prop["type"] == "relation" and config.get("database") in pages:
            targets.add(prop["id"])
            config["database"] = pages[config["database"]]
        if prop["type"] == "rollup" and isinstance(config.get("property"), str):
            stem, _, parent = config["property"].rpartition("-")
            if parent.isdigit() and int(parent) in pages:
                config["property"] = f"{stem}-{pages[int(parent)]}"
        db.execute("INSERT INTO properties VALUES (?, ?, ?, ?, ?, ?)",
                   (ids[prop["id"]], new, prop["name"], prop["type"], dump(config), prop["position"]))

    for view in views:
        db.execute("INSERT INTO views VALUES (?, ?, ?, ?, ?, ?)",
                   (ids[view["id"]], new, view["name"], view["type"], swap(view["config"]), view["position"]))
    for r in db.execute("SELECT id, props FROM pages WHERE parent_id = ?", (new,)).fetchall():
        previous = json.loads(r["props"])
        for key in targets & previous.keys():
            if isinstance(previous[key], list):
                previous[key] = [pages.get(value, value) for value in previous[key]]
        props = {ids.get(k, k): v for k, v in previous.items()}
        db.execute("UPDATE pages SET props = ? WHERE id = ?", (dump(props), r["id"]))


# --- trash ----------------------------------------------------------

def trash(db: Connection, page_id: int, at: str) -> None:
    alive(db, page_id)
    db.execute(SUBTREE + "UPDATE pages SET trash_root = ?, trashed_at = ? WHERE id IN (SELECT id FROM sub) AND trash_root IS NULL",
               (page_id, page_id, at))


def trashed(db: Connection) -> list[dict]:
    return [dict(r) for r in db.execute(
        "SELECT id, title, icon, kind, trashed_at, (SELECT count(*) FROM pages x WHERE x.trash_root = p.id) - 1 AS inside "
        "FROM pages p WHERE trash_root = id ORDER BY trashed_at DESC, id DESC")]


def in_trash(db: Connection, page_id: int) -> Row:
    found = db.execute("SELECT * FROM pages WHERE id = ? AND trash_root = id", (page_id,)).fetchone()
    if not found:
        raise missing("This page is not in the trash.")
    return found


def restore(db: Connection, page_id: int) -> None:
    p = in_trash(db, page_id)
    parent = db.execute("SELECT trash_root FROM pages WHERE id = ?", (p["parent_id"],)).fetchone() if p["parent_id"] else None
    db.execute("UPDATE pages SET trash_root = NULL, trashed_at = NULL WHERE trash_root = ?", (page_id,))
    if parent and parent["trash_root"]:
        move(db, page_id, None, None, False)


def erase(db: Connection, page_id: int) -> None:
    """Permanent deletion. What was trashed separately stays there."""
    in_trash(db, page_id)
    gone = [r[0] for r in db.execute(SUBTREE + "SELECT id FROM sub", (page_id,))]
    marks = ",".join("?" * len(gone))
    db.execute(f"UPDATE pages SET parent_id = NULL WHERE trash_root = id AND id != ? AND parent_id IN ({marks})", (page_id, *gone))
    gone = [r[0] for r in db.execute(SUBTREE + "SELECT id FROM sub", (page_id,))]
    db.executemany("DELETE FROM pages_fts WHERE rowid = ?", [(i,) for i in gone])
    db.execute("DELETE FROM pages WHERE id = ?", (page_id,))


# --- history ---------------------------------------------------------

def snapshot(db: Connection, page_id: int, now: datetime, title: str, content: str) -> None:
    last = db.execute("SELECT content FROM versions WHERE page_id = ? ORDER BY id DESC LIMIT 1", (page_id,)).fetchone()
    if content == "[]" or (last and last["content"] == content):
        return
    db.execute("INSERT INTO versions(page_id, at, title, content) VALUES (?, ?, ?, ?)", (page_id, now.isoformat(), title, content))
    # Everything for 7 days, then the last one of each day.
    old = db.execute("SELECT id, at FROM versions WHERE page_id = ? AND at < ? ORDER BY id DESC",
                     (page_id, (now - KEEP_ALL).isoformat())).fetchall()
    seen: set[str] = set()
    for v in old:
        day = v["at"][:10]
        if day in seen:
            db.execute("DELETE FROM versions WHERE id = ?", (v["id"],))
        seen.add(day)


def versions(db: Connection, page_id: int) -> list[dict]:
    row(db, page_id)
    return [dict(r) for r in db.execute(
        "SELECT id, at, title, length(content) AS size FROM versions WHERE page_id = ? ORDER BY id DESC", (page_id,))]


def version(db: Connection, version_id: int) -> dict:
    v = db.execute("SELECT * FROM versions WHERE id = ?", (version_id,)).fetchone()
    if not v:
        raise missing("This version no longer exists.")
    return {**dict(v), "content": json.loads(v["content"])}
