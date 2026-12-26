"""Notes, media and the card browser."""
import hashlib
from pathlib import Path

from anki.collection import AddNoteRequest, Collection, SearchNode
from anki.notes import Note

from .engine import Problem, clean, kind_of, need_deck, strip
from .richtext import rich

IMAGES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg"}
IMAGE_TYPES = {"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp",
               "image/avif": ".avif", "image/svg+xml": ".svg"}
COLUMNS = ["noteFld", "deck", "cardDue", "cardIvl", "template"]
CHECKS = {0: None, 1: "empty", 2: "duplicate", 3: "missing_cloze", 4: "not_cloze", 5: "not_cloze"}
REFUSED = {"empty": "The first field is empty.",
           "missing_cloze": "No cloze yet: select a word, then “Cloze”.",
           "not_cloze": "Clozes only work in the “Cloze” note type."}


def notetypes(col: Collection) -> list[dict]:
    return [{"id": m["id"], "name": m["name"], "kind": kind_of(m), "cloze": m["type"] == 1, "css": m["css"],
             "fields": [f["name"] for f in m["flds"]],
             "templates": [{"name": t["name"], "front": t["qfmt"], "back": t["afmt"]} for t in m["tmpls"]]}
            for m in col.models.all()]


def show(col: Collection, note_id: int) -> dict:
    note = col.get_note(note_id)
    model = note.note_type()
    cards = note.cards()
    return {"id": note.id, "notetype_id": note.mid, "kind": kind_of(model), "tags": note.tags,
            "fields": [{"name": n, "html": v, "rich": rich(v)} for n, v in note.items()],
            "deck_id": cards[0].current_deck_id() if cards else 1,
            "cards": [{"id": c.id, "ord": c.ord, "deck": col.decks.name(c.current_deck_id())} for c in cards]}


def _fill(col: Collection, note: Note, fields: list[str], tags: list[str]):
    if len(fields) != len(note.fields):
        raise Problem("This note type has changed. Reload the page.")
    note.fields = fields
    note.tags = [t for tag in tags for t in col.tags.split(tag)]


def draft(col: Collection, notetype_id: int, fields: list[str], tags: list[str]) -> Note:
    model = col.models.get(notetype_id)
    if not model:
        raise Problem("This note type no longer exists.", 404)
    note = col.new_note(model)
    _fill(col, note, fields, tags)
    return note


def twins(col: Collection, notetype_id: int, first_field: str) -> str:
    """Search that shows the notes sharing the same first field."""
    return col.build_search_string(SearchNode(dupe=SearchNode.Dupe(notetype_id=notetype_id, first_field=first_field)))


def check(col: Collection, notetype_id: int, fields: list[str], note_id: int | None) -> str | None:
    if note_id:
        note = col.get_note(note_id)
        _fill(col, note, fields, note.tags)
    else:
        note = draft(col, notetype_id, fields, [])
    return CHECKS.get(note.fields_check())


def add(col: Collection, notes: list[Note], deck_id: int):
    if need_deck(col, deck_id)["dyn"]:
        raise Problem("Cards cannot be added to a filtered deck. Choose another deck.")
    for note in notes:
        if problem := REFUSED.get(CHECKS.get(note.fields_check())):
            raise Problem(problem)
    col.add_notes([AddNoteRequest(n, deck_id) for n in notes])


def update(col: Collection, note_id: int, fields: list[str], tags: list[str]) -> list[int]:
    """Return the note's cards that no longer have content (cloze or mask removed)."""
    note = col.get_note(note_id)
    _fill(col, note, fields, tags)
    if problem := REFUSED.get(CHECKS.get(note.fields_check())):
        raise Problem(problem)
    col.update_note(note)
    return [c for n in col.get_empty_cards().notes if n.note_id == note_id for c in n.card_ids]


def add_image(col: Collection, name: str, mime: str, data: bytes) -> str:
    suffix = Path(name).suffix.lower()
    if suffix not in IMAGES:
        suffix = IMAGE_TYPES.get(mime, "")
    if not suffix:
        raise Problem("This file is not a supported image (png, jpg, gif, webp, avif, svg).")
    stem = Path(name).stem
    if not stem or stem.lower() in ("image", "blob"):  # pasted image: the name says nothing
        stem = f"image-{hashlib.sha1(data).hexdigest()[:16]}"
    return col.media.write_data(stem + suffix, data)


# --- browser

def search(col: Collection, query: str, column: str, reverse: bool) -> list[int]:
    if column not in COLUMNS:
        raise Problem("Unknown sort.")
    return list(col.find_cards(query, order=col.get_browser_column(column), reverse=reverse))


def rows(col: Collection, card_ids: list[int]) -> list[dict]:
    col._backend.set_active_browser_columns(COLUMNS)
    out = []
    for cid in card_ids:
        try:
            card = col.get_card(cid)
            cells = [clean(c[0]) for c in col.browser_row_for_id(cid)[0]]
        except Exception as e:
            if type(e).__name__ in ("NotFoundError", "DeletedError"):
                continue  # deleted since the search
            raise
        note = card.note()
        kind = kind_of(note.note_type())
        text = cells[0]
        if kind == "occlusion":  # the sort field only holds the mask coordinates
            text = strip(note.fields[2]) or strip(note.fields[3]) or "Occlusion d'image"
        out.append({"id": cid, "note_id": card.nid, "text": text, "deck": cells[1], "due": cells[2],
                    "interval": cells[3], "template": cells[4], "kind": kind, "tags": note.tags,
                    "flag": card.user_flag(), "suspended": card.queue == -1, "buried": card.queue in (-2, -3)})
    return out


def bulk(col: Collection, ids: list[int], action: str, value) -> int:
    """One action on several cards, undoable. Returns the number of items changed."""
    def notes():
        return list({col.get_card(i).nid for i in ids})
    match action:
        case "move":
            if need_deck(col, int(value or 0))["dyn"]:
                raise Problem("Cards cannot be moved to a filtered deck. Change its search instead.")
            return col.set_deck(ids, int(value)).count
        case "flag":
            if value not in range(8):
                raise Problem("Unknown flag.")
            return col.set_user_flag_for_cards(value, ids).count
        case "suspend":
            return col.sched.suspend_cards(ids).count
        case "bury":
            return col.sched.bury_cards(ids).count
        case "suspend_note":
            return col.sched.suspend_notes(notes()).count
        case "bury_note":
            return col.sched.bury_notes(notes()).count
        case "restore":
            col.sched.unsuspend_cards(ids)
            return len(ids)
        case "add_tags" | "remove_tags":
            tags = " ".join(col.tags.split(str(value or "")))
            if not tags:
                raise Problem("Write at least one tag.")
            change = col.tags.bulk_add if action == "add_tags" else col.tags.bulk_remove
            return change(notes(), tags).count
        case "delete":
            return col.remove_notes(notes()).count
        case "delete_cards":
            return col.remove_cards_and_orphaned_notes(ids).count
    raise Problem("Unknown action.")
