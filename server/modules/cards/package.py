"""Import and export of Anki packages."""
import json
import re
import zipfile
from compression import zstd
from pathlib import Path

from anki import import_export_pb2 as pb
from anki.collection import (Collection, DeckIdLimit, ExportAnkiPackageOptions, ImportAnkiPackageOptions,
                             ImportAnkiPackageRequest)

from .engine import Problem, need_deck, strip

MAX_FILE = 1024 ** 3          # 1 GB uploaded
MAX_UNPACKED = 4 * 1024 ** 3  # 4 GB once unpacked
MAX_LIST = 64 * 1024 ** 2
COLLECTIONS = {"collection.anki21b", "collection.anki21", "collection.anki2"}
# the app's backup leaves these names out
RESERVED = re.compile(r"\.part$|^\.DS_Store$")
INVALID = "This file is not a readable Anki package. Export it again from Anki as .apkg."


def _unpacked(z: zipfile.ZipFile, name: str, limit: int, keep: bool) -> bytes:
    """Unpack while counting: a small booby-trapped file must not fill the disk."""
    out, size = [], 0
    with z.open(name) as raw, zstd.open(raw) as f:
        while chunk := f.read(1 << 20):
            size += len(chunk)
            if size > limit:
                raise Problem("This package is too large once unpacked.", 413)
            if keep:
                out.append(chunk)
    return b"".join(out)


def inspect(path: Path):
    """Refuse an unreadable, oversized or awkward file before handing it to Anki."""
    try:
        with zipfile.ZipFile(path) as z:
            names = set(z.namelist())
            if not names & COLLECTIONS or "media" not in names:
                raise Problem(INVALID)
            if sum(i.file_size for i in z.infolist()) > MAX_UNPACKED:
                raise Problem("This package is too large once unpacked.", 413)
            media = []
            if "collection.anki21b" in names:
                _unpacked(z, "collection.anki21b", MAX_UNPACKED, keep=False)
                entries = pb.MediaEntries.FromString(_unpacked(z, "media", MAX_LIST, keep=True)).entries
                if sum(e.size for e in entries) > MAX_UNPACKED:
                    raise Problem("This package is too large once unpacked.", 413)
                media = [e.name for e in entries]
            else:
                media = list(json.loads(z.read("media") or b"{}").values())
    except Problem:
        raise
    except Exception as e:  # damaged zip, zstd, protobuf or json
        raise Problem(INVALID) from e
    if bad := [n for n in media if RESERVED.search(n)]:
        raise Problem(f"This package has a media file with a reserved name (“{bad[0]}”). Rename it in Anki, then export.")


def _totals(col: Collection) -> dict:
    return {"notes": col.note_count(), "cards": col.card_count(),
            "decks": len(col.decks.all_names_and_ids(skip_empty_default=True)),
            "media": sum(1 for _ in Path(col.media.dir()).iterdir())}


def load(col: Collection, path: Path, scheduling: bool) -> dict:
    before = _totals(col)
    log = col.import_anki_package(ImportAnkiPackageRequest(package_path=str(path), options=ImportAnkiPackageOptions(
        with_scheduling=scheduling, with_deck_configs=scheduling))).log
    after = _totals(col)

    def sample(notes) -> list[str]:
        return [strip(n.fields[0])[:120] for n in notes[:20] if n.fields]
    return {
        "found": log.found_notes, "new": len(log.new), "updated": len(log.updated), "duplicate": len(log.duplicate),
        "skipped": [{"why": why, "count": len(notes), "examples": sample(notes)} for why, notes in (
            ("Note type differs from the one already here", log.conflicting),
            ("Note type missing from the file", log.missing_notetype),
            ("Deck missing from the file", log.missing_deck),
            ("Empty first field", log.empty_first_field)) if notes],
        "added": {k: after[k] - before[k] for k in after},
    }


def save(col: Collection, deck_id: int, path: Path, scheduling: bool, media: bool) -> str:
    """Write the package and return a suitable file name."""
    name = need_deck(col, deck_id)["name"]
    if not col.export_anki_package(
            out_path=str(path), limit=DeckIdLimit(deck_id),
            options=ExportAnkiPackageOptions(with_scheduling=scheduling, with_deck_configs=scheduling, with_media=media)):
        raise Problem("This deck is empty: nothing to export.")
    return re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "-", name) + ".apkg"
