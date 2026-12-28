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

from . import calculations, pages

AUTOMATIC = {"created_time", "edited_time", "unique_id"} | calculations.COMPUTED
CHOICES = {"select", "status"}
WITH_OPTIONS = CHOICES | {"multi_select"}
TEXTS = {"text", "url", "email", "phone"}
TYPES = TEXTS | WITH_OPTIONS | AUTOMATIC | {"number", "date", "checkbox", "files", "relation"}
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
    if type == "number" and calculations.number(value) is not None:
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
    return add_item(db, "properties", database_id, name, type, property_config(db, database_id, type, config))


def property_config(db: Connection, database_id: int, kind: str, config: dict, previous: dict | None = None) -> dict:
    if kind == "relation":
        target = config.get("database")
        if target is None:
            return {}
        if type(target) is not int or not db.execute(
            "SELECT 1 FROM pages WHERE id = ? AND kind = 'database' AND trash_root IS NULL", (target,)
        ).fetchone():
            raise refuse("Choose a database for this relation.")
        return {"database": target}
    if kind not in calculations.COMPUTED:
        return check_config(config)
    columns = items(db, "properties", database_id)
    if kind == "rollup":
        relation, field = config.get("relation"), config.get("property")
        function = config.get("aggregate", "count")
        if not isinstance(function, str) or function not in calculations.AGGREGATES:
            raise refuse("Choose a supported rollup calculation.")
        if relation is None:
            return {}
        linked = next((p for p in columns if p["id"] == relation and p["type"] == "relation"), None)
        if not linked or not (target := linked["config"].get("database")):
            raise refuse("Choose a relation with a linked database.")
        if function != "count" and not any(
            p["id"] == field and p["type"] in calculations.NUMERIC
            for p in items(db, "properties", target)
        ):
            raise refuse("Choose a numeric column from the linked database.")
        return {"relation": relation, "aggregate": function, "property": field if function != "count" else None}

    expression = config.get("expression", "")
    if not isinstance(expression, str):
        raise refuse("Enter an arithmetic formula.")
    expression = expression.strip()
    if not expression:
        return {}
    old = previous or {}
    if old.get("type") == "formula" and old["config"].get("expression") == expression:
        return old["config"]
    try:
        _, refs = calculations.formula(expression)
    except (SyntaxError, ValueError, RecursionError):
        raise refuse("Use numbers, [column names], parentheses and +, -, * or /.") from None
    ids = []
    for name in refs:
        matches = [p["id"] for p in columns if p["name"].casefold() == name.casefold()
                   and p["type"] in calculations.NUMERIC and p["id"] != old.get("id")]
        if len(matches) != 1:
            raise refuse(f"Choose an unambiguous numeric column for [{name}].")
        ids.append(matches[0])
    return {"expression": expression, "references": ids}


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
    changing_type = bool(type and type != p["type"])
    new_type = type or p["type"]
    keep_options = new_type in WITH_OPTIONS and p["type"] in WITH_OPTIONS
    new_config = p["config"] if not changing_type or keep_options else {}
    if config is not None:
        new_config = config
    if changing_type and new_type == "status" and p["type"] not in WITH_OPTIONS:
        new_config = {**new_config, "options": [dict(o) for o in STATUS]}
    if changing_type or config is not None:
        new_config = property_config(db, p["database_id"], new_type, new_config, p)
    if changing_type or (new_type == "relation" and new_config != p["config"]):
        new_config = json.loads(json.dumps(new_config))
        change_values(db, p, new_type, new_config, force)
    db.execute("UPDATE properties SET name = coalesce(?, name), type = coalesce(?, type), config = ? WHERE id = ?",
               (name, type, pages.dump(new_config), property_id))


def change_values(db: Connection, p: dict, type: str, config: dict, force: bool) -> None:
    changes, lost = [], 0
    for r in db.execute("SELECT id, props FROM pages WHERE parent_id = ?", (p["database_id"],)).fetchall():
        props = json.loads(r["props"])
        if p["id"] not in props:
            continue
        old = props.pop(p["id"])
        value = None if "relation" in (p["type"], type) or type in calculations.COMPUTED else convert(
            p["type"], p["config"], type, config, old
        )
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
    columns = items(db, "properties", database_id)
    rows = [dict(r) for r in db.execute(
        "SELECT id, title, icon, cover, props, serial, is_template, created_at, updated_at FROM pages "
        "WHERE parent_id = ? AND trash_root IS NULL ORDER BY position, id", (database_id,))]
    for r in rows:
        r["props"] = json.loads(r["props"])
    source = calculations.Values(db, database_id, [r for r in rows if not r["is_template"]], columns,
                                 lambda target: items(db, "properties", target))
    for r in rows:
        if r["is_template"]:
            continue
        for p in columns:
            if p["type"] in calculations.COMPUTED:
                if (value := source.display(database_id, r, p)) is not None:
                    r["props"][p["id"]] = value
            elif p["type"] == "relation":
                related = source.related(r, p)
                r["props"].pop(p["id"], None)
                if related:
                    r["props"][p["id"]] = [row["id"] for row in related]
                    r.setdefault("relations", {})[p["id"]] = [
                        {"id": row["id"], "title": row["title"]} for row in related
                    ]
    return {"id": d["id"], "title": d["title"], "icon": d["icon"],
            "properties": columns, "views": items(db, "views", database_id),
            "rows": [r for r in rows if not r["is_template"]],
            "templates": [{k: r[k] for k in ("id", "title", "icon")} for r in rows if r["is_template"]]}


def cleaned(db: Connection, database_id: int, values: dict[str, Any], known: dict[str, dict] | None = None) -> dict[str, Any]:
    known = known or {p["id"]: p for p in items(db, "properties", database_id)}
    out = {}
    for key, value in values.items():
        if key not in known:
            raise refuse("This column no longer exists.")
        p = known[key]
        if p["type"] in AUTOMATIC:
            raise refuse("This column fills itself in.")
        if is_empty(value):
            out[key] = None
        elif p["type"] == "relation":
            target = p["config"].get("database")
            if not target or not isinstance(value, list) or not all(type(v) is int for v in value):
                raise refuse("Choose rows from the linked database.")
            ids = list(dict.fromkeys(value))
            found = db.execute(
                "SELECT count(*) FROM pages WHERE parent_id = ? AND trash_root IS NULL AND is_template = 0 "
                "AND id IN (SELECT value FROM json_each(?))", (target, json.dumps(ids))
            ).fetchone()[0]
            if found != len(ids):
                raise refuse("A selected row is no longer in the linked database.")
            out[key] = ids
        else:
            out[key] = clean(p["type"], p["config"], value)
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
