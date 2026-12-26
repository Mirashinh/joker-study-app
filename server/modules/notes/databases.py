"""Databases: columns, views and values. An item is a page whose parent is the database.

Filters, sorts and groups are computed by the interface: the server only keeps the view settings."""
import json
import math
import re
import secrets
from datetime import date, datetime
from sqlite3 import Connection
from typing import Any

from fastapi import HTTPException

from . import pages

AUTOMATIC = {"created_time", "edited_time", "unique_id"}
CHOICES = {"select", "status"}
WITH_OPTIONS = CHOICES | {"multi_select"}
TEXTS = {"text", "url", "email", "phone"}
TYPES = TEXTS | WITH_OPTIONS | AUTOMATIC | {"number", "date", "checkbox", "files"}
VIEWS = {"table", "board", "calendar", "gallery", "list", "timeline"}
COLORS = ("grey", "red", "orange", "yellow", "green", "blue", "purple", "pink")
STATUS = [{"id": "todo", "name": "To do", "color": "grey", "group": "todo"},
          {"id": "doing", "name": "In progress", "color": "blue", "group": "doing"},
          {"id": "done", "name": "Done", "color": "green", "group": "done"}]
URL = re.compile(r"(https?://|mailto:|tel:)\S+", re.I)
FILE_URL = re.compile(r"/api/notes/files/[0-9a-f]{64}(/[^/?#]*)?")


def refuse(why: str) -> HTTPException:
    return HTTPException(422, why)


def new_id(prefix: str) -> str:
    return prefix + secrets.token_hex(5)


# --- values ------------------------------------------------------------

def moment(value: Any) -> str:
    try:
        text = str(value)
        (datetime if "T" in text else date).fromisoformat(text)
    except ValueError:
        raise refuse("This date is not valid.") from None
    return text


def clean(type: str, config: dict, value: Any) -> Any:
    """Value ready to be saved, or a 422 error."""
    options = {o["id"] for o in config.get("options", [])}
    if type in AUTOMATIC:
        raise refuse("This column fills itself in.")
    if type in TEXTS and isinstance(value, str):
        if type == "url" and re.match(r"\s*(javascript|data|vbscript):", value, re.I):
            raise refuse("This address is not accepted.")
        return value
    if type == "number" and isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return value
    if type == "checkbox" and isinstance(value, bool):
        return value
    if type in CHOICES and isinstance(value, str) and value in options:
        return value
    if type == "multi_select" and isinstance(value, list) and all(isinstance(v, str) and v in options for v in value):
        return list(dict.fromkeys(value))
    if type == "date" and isinstance(value, dict) and value.get("start"):
        start = moment(value["start"])
        end = moment(value["end"]) if value.get("end") else None
        if end and (end[:10] < start[:10] or ("T" in end and "T" in start and end < start)):
            raise refuse("The end is before the start.")
        return {"start": start, "end": end}
    if type == "files" and isinstance(value, list) and all(
            isinstance(f, dict) and isinstance(f.get("name"), str) and FILE_URL.fullmatch(str(f.get("url"))) for f in value):
        return [{"name": f["name"], "url": f["url"]} for f in value]
    raise refuse("This value does not fit the column.")


def is_empty(value: Any) -> bool:
    return value is None or value == "" or value == [] or value is False


def as_text(type: str, config: dict, value: Any) -> str:
    names = {o["id"]: o["name"] for o in config.get("options", [])}
    if type in CHOICES:
        return names.get(value, "")
    if type == "multi_select":
        return ", ".join(names[v] for v in value if v in names)
    if type == "date":
        return " → ".join(v for v in (value["start"], value.get("end")) if v)
    if type == "checkbox":
        return "Yes" if value else ""
    if type == "files":
        return ", ".join(f["name"] for f in value)
    return f"{value:g}" if isinstance(value, float) else str(value)


def convert(old: str, old_config: dict, new: str, config: dict, value: Any) -> Any:
    """Value in the new type, or None if it has no equivalent. Creates missing options."""
    if old in WITH_OPTIONS and new in WITH_OPTIONS:
        many = value if isinstance(value, list) else [value]
        return many if new == "multi_select" else many[0] if len(many) == 1 else None
    text = as_text(old, old_config, value).strip()
    if new in TEXTS:
        return text
    if new in WITH_OPTIONS:
        parts = [p.strip() for p in text.split(",") if p.strip()] if new == "multi_select" else [text]
        ids = [option(config, p) for p in parts]
        return ids if new == "multi_select" else ids[0]
    if new == "number":
        try:
            number = float(text.replace("\u202f", "").replace(" ", "").replace(",", "."))
        except ValueError:
            return None
        return None if not math.isfinite(number) else int(number) if number.is_integer() else number
    if new == "checkbox":
        return True if text.lower() in {"oui", "yes", "true", "vrai", "x", "1"} else None
    if new == "date":
        try:
            return clean("date", {}, {"start": text})
        except HTTPException:
            return None
    return None


def option(config: dict, name: str) -> str:
    """Id of the option `name`, created if needed."""
    options = config.setdefault("options", [])
    for o in options:
        if o["name"].casefold() == name.casefold():
            return o["id"]
    options.append({"id": new_id("o"), "name": name, "color": COLORS[len(options) % len(COLORS)]})
    return options[-1]["id"]


# --- columns and views --------------------------------------------------

def database(db: Connection, database_id: int):
    p = pages.row(db, database_id)
    if p["kind"] != "database":
        raise pages.missing("This page is not a database.")
    return p


def items(db: Connection, table: str, database_id: int) -> list[dict]:
    rows = db.execute(f"SELECT id, name, type, config FROM {table} WHERE database_id = ? ORDER BY position, rowid", (database_id,))
    return [{**dict(r), "config": json.loads(r["config"])} for r in rows]


def item(db: Connection, table: str, item_id: str) -> dict:
    r = db.execute(f"SELECT * FROM {table} WHERE id = ?", (item_id,)).fetchone()
    if not r:
        raise pages.missing("This column or view no longer exists.")
    return {**dict(r), "config": json.loads(r["config"])}


def add_item(db: Connection, table: str, database_id: int, name: str, type: str, config: dict) -> str:
    item_id = f"{new_id('p' if table == 'properties' else 'v')}-{database_id}"
    db.execute(f"INSERT INTO {table} SELECT ?, ?, ?, ?, ?, coalesce(max(position), -1) + 1 FROM {table} WHERE database_id = ?",
               (item_id, database_id, name, type, pages.dump(config), database_id))
    return item_id


def add_property(db: Connection, database_id: int, name: str, type: str, config: dict) -> str:
    database(db, database_id)
    if type not in TYPES:
        raise refuse("This column type does not exist yet.")
    if type == "status" and not config.get("options"):
        config = {**config, "options": STATUS}
    return add_item(db, "properties", database_id, name, type, check_config(config))


def check_config(config: dict) -> dict:
    options = config.get("options", [])
    if not isinstance(options, list) or not all(
            isinstance(o, dict) and isinstance(o.get("id"), str) and isinstance(o.get("name"), str) for o in options) \
            or len({o["id"] for o in options}) != len(options):
        raise refuse("This column's options are not valid.")
    return config


def add_view(db: Connection, database_id: int, name: str, type: str, config: dict) -> str:
    database(db, database_id)
    if type not in VIEWS:
        raise refuse("This view type does not exist.")
    return add_item(db, "views", database_id, name, type, config)


def seed(db: Connection, database_id: int) -> None:
    """Columns and views of a new database."""
    status = add_property(db, database_id, "Status", "status", {})
    add_property(db, database_id, "Tags", "multi_select", {"options": []})
    add_view(db, database_id, "Table", "table", {})
    add_view(db, database_id, "Board", "board", {"group": status})


def change_property(db: Connection, property_id: str, name: str | None, type: str | None, config: dict | None, force: bool) -> None:
    p = item(db, "properties", property_id)
    if type is not None and type not in TYPES:
        raise refuse("This column type does not exist yet.")
    new_config = check_config(config if config is not None else p["config"])
    if type and type != p["type"]:
        new_config = json.loads(json.dumps(new_config))
        if type == "status" and p["type"] not in WITH_OPTIONS:
            new_config["options"] = [dict(o) for o in STATUS]
        change_values(db, p, type, new_config, force)
    db.execute("UPDATE properties SET name = coalesce(?, name), type = coalesce(?, type), config = ? WHERE id = ?",
               (name, type, pages.dump(new_config), property_id))


def change_values(db: Connection, p: dict, type: str, config: dict, force: bool) -> None:
    changes, lost = [], 0
    for r in db.execute("SELECT id, props FROM pages WHERE parent_id = ?", (p["database_id"],)).fetchall():
        props = json.loads(r["props"])
        if p["id"] not in props:
            continue
        old = props.pop(p["id"])
        value = convert(p["type"], p["config"], type, config, old)
        if not is_empty(value):
            props[p["id"]] = value
        elif not is_empty(old):
            lost += 1
        changes.append((pages.dump(props), r["id"]))
    if lost and not force:
        s = "s" if lost > 1 else ""
        raise HTTPException(409, f"{lost} value{s} cannot be converted and "
                                 "will be erased.")
    db.executemany("UPDATE pages SET props = ? WHERE id = ?", changes)


def delete_property(db: Connection, property_id: str) -> None:
    p = item(db, "properties", property_id)
    db.execute("DELETE FROM properties WHERE id = ?", (property_id,))
    changes = []
    for r in db.execute("SELECT id, props FROM pages WHERE parent_id = ?", (p["database_id"],)).fetchall():
        props = json.loads(r["props"])
        if props.pop(property_id, None) is not None:
            changes.append((pages.dump(props), r["id"]))
    db.executemany("UPDATE pages SET props = ? WHERE id = ?", changes)


def order(db: Connection, table: str, database_id: int, ids: list[str]) -> None:
    db.executemany(f"UPDATE {table} SET position = ? WHERE id = ? AND database_id = ?",
                   [(n, i, database_id) for n, i in enumerate(ids)])


def change_view(db: Connection, view_id: str, name: str | None, type: str | None, config: dict | None) -> None:
    item(db, "views", view_id)
    if type is not None and type not in VIEWS:
        raise refuse("This view type does not exist.")
    db.execute("UPDATE views SET name = coalesce(?, name), type = coalesce(?, type), config = coalesce(?, config) WHERE id = ?",
               (name, type, None if config is None else pages.dump(config), view_id))


def delete_view(db: Connection, view_id: str) -> None:
    v = item(db, "views", view_id)
    if db.execute("SELECT count(*) FROM views WHERE database_id = ?", (v["database_id"],)).fetchone()[0] == 1:
        raise HTTPException(400, "A database keeps at least one view.")
    db.execute("DELETE FROM views WHERE id = ?", (view_id,))


# --- items --------------------------------------------------------------

def read(db: Connection, database_id: int) -> dict:
    d = database(db, database_id)
    rows = [dict(r) for r in db.execute(
        "SELECT id, title, icon, cover, props, serial, is_template, created_at, updated_at FROM pages "
        "WHERE parent_id = ? AND trash_root IS NULL ORDER BY position, id", (database_id,))]
    for r in rows:
        r["props"] = json.loads(r["props"])
    return {"id": d["id"], "title": d["title"], "icon": d["icon"],
            "properties": items(db, "properties", database_id), "views": items(db, "views", database_id),
            "rows": [r for r in rows if not r["is_template"]],
            "templates": [{k: r[k] for k in ("id", "title", "icon")} for r in rows if r["is_template"]]}


def cleaned(db: Connection, database_id: int, values: dict[str, Any], known: dict[str, dict] | None = None) -> dict[str, Any]:
    known = known or {p["id"]: p for p in items(db, "properties", database_id)}
    out = {}
    for key, value in values.items():
        if key not in known:
            raise refuse("This column no longer exists.")
        p = known[key]
        out[key] = None if is_empty(value) and p["type"] not in AUTOMATIC else clean(p["type"], p["config"], value)
    return out


def add_row(db: Connection, at: str, database_id: int, title: str, values: dict[str, Any], template_id: int | None = None,
            is_template: bool = False, known: dict[str, dict] | None = None) -> int:
    start: dict[str, Any] = {}
    if template_id is not None:
        t = pages.alive(db, template_id)
        if t["parent_id"] != database_id or not t["is_template"]:
            raise pages.missing("This template no longer exists.")
        start = {"icon": t["icon"], "content": json.loads(t["content"])}
        title, values = title or t["title"], {**json.loads(t["props"]), **values}
    else:
        database(db, database_id)
    props = {k: v for k, v in cleaned(db, database_id, values, known).items() if v is not None}
    return pages.create(db, at, parent_id=database_id, title=title, props=props, is_template=is_template, **start)


def set_values(db: Connection, page_id: int, at: str, values: dict[str, Any]) -> None:
    p = pages.alive(db, page_id)
    if p["parent_id"] is None:
        raise pages.missing("This page is not in a database.")
    props = {**json.loads(p["props"]), **cleaned(db, p["parent_id"], values)}
    db.execute("UPDATE pages SET props = ?, updated_at = ? WHERE id = ?",
               (pages.dump({k: v for k, v in props.items() if v is not None}), at, page_id))
    pages.index(db, page_id)
