import hashlib
import json
import os
import re
import shutil
import sqlite3
import tempfile
import zipfile
from contextlib import closing, contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path, PurePosixPath
from typing import Callable, Iterable, Literal

from .config import Config
from .db import MigrationError, Store

NAME = re.compile(r"joker-(\d{8}T\d{6}Z)(?:-(\d+))?-(auto|manuelle|avant-migration|avant-restauration)\.zip")
DRIVE_FOLDER = "Joker Study Backups"
BLOBS = "fichiers"
SHA = re.compile(r"[0-9a-f]{64}")
DATABASES = {".db", ".db2", ".anki2"}
DAY, WEEK = timedelta(days=1), timedelta(days=7)


class BackupError(Exception):
    pass


@dataclass(frozen=True)
class Archive:
    path: Path
    created_at: datetime
    serial: int
    reason: str

    @property
    def name(self) -> str:
        return self.path.name


def parse(path: Path) -> Archive | None:
    m = NAME.fullmatch(path.name)
    if not m:
        return None
    at = datetime.strptime(m[1], "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
    return Archive(path, at, int(m[2] or 0), m[3])


def listing(folder: Path) -> list[Archive]:
    """The app's archives, newest first."""
    if not folder.is_dir():
        return []
    found = [a for a in map(parse, folder.iterdir()) if a]
    return sorted(found, key=lambda a: (a.created_at, a.serial), reverse=True)


def to_keep(archives: Iterable[Archive], now: datetime) -> set[str]:
    """Everything under 24 h old, then the last one of 7 days, 4 weeks and 6 months."""
    archives = list(archives)
    keep = {a.name for a in archives if now - a.created_at < DAY}
    for count, period in ((7, "%Y-%m-%d"), (4, "%G-%V"), (6, "%Y-%m")):
        latest: dict[str, str] = {}
        for a in archives:
            latest.setdefault(a.created_at.astimezone().strftime(period), a.name)
        keep.update(list(latest.values())[:count])
    return keep


def sha256(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def safe_parts(rel: str) -> tuple[str, ...]:
    parts = PurePosixPath(rel).parts
    if not parts or rel.startswith("/") or ".." in parts or "\\" in rel:
        raise BackupError("Damaged backup: forbidden path.")
    return parts


def is_top_level(rel: str) -> bool:
    """True for data/x and data/modules/<id>/x: databases live there. Anything deeper is a user file."""
    parts = PurePosixPath(rel).parts
    return len(parts) == 1 or (len(parts) == 3 and parts[0] == "modules")


def check_database(path: Path, name: str):
    with closing(sqlite3.connect(path)) as db:
        if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise BackupError(f"Damaged backup: {name} cannot be read.")


def extract(archive: Path, target: Path, max_schema: int, blobs: Literal["skip", "check", "copy"]) -> None:
    """Extract into `target`, checking everything. Raises BackupError on the slightest mismatch.

    Databases are inside the archive, other files next to it in "fichiers/<hash>"."""
    try:
        with zipfile.ZipFile(archive) as z:
            manifest = json.loads(z.read("manifest.json"))
            files: dict[str, str] = manifest["files"]
            inside: list[str] = manifest["databases"]
            if int(manifest["schema_version"]) > max_schema:
                raise BackupError("This backup was made by a newer version of the app.")
            if sorted(z.namelist()) != sorted(["manifest.json", *(f"data/{f}" for f in inside)]) \
                    or not set(inside) <= set(files) or "app.db" not in inside:
                raise BackupError("Damaged backup: the file list does not match.")
            for rel, expected in files.items():
                out = target.joinpath(*safe_parts(rel))
                if rel in inside:
                    out.parent.mkdir(parents=True, exist_ok=True)
                    with z.open(f"data/{rel}") as src, out.open("wb") as dst:
                        shutil.copyfileobj(src, dst)
                elif blobs == "skip":
                    continue
                else:
                    if not SHA.fullmatch(expected):
                        raise BackupError("Damaged backup: invalid hash.")
                    blob = archive.parent / BLOBS / expected
                    if not blob.is_file():
                        raise BackupError(f"Damaged backup: {rel} is missing.")
                    if blobs == "check":
                        out = blob
                    else:
                        out.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copyfile(blob, out)
                if sha256(out) != expected:
                    raise BackupError(f"Damaged backup: {rel} has changed.")
        for rel in inside:
            if rel.endswith(".db"):  # Anki databases use Anki's own collations: the hash is enough
                check_database(target / rel, rel)
    except BackupError:
        raise
    except Exception as e:
        raise BackupError(f"Damaged or unreadable backup ({type(e).__name__}).") from e


def copy_checked(src: Path, dst: Path, digest: str):
    """Full copy or nothing: never a half-written file under its final name."""
    part = dst.with_name(dst.name + ".part")
    try:
        shutil.copyfile(src, part)
        if sha256(part) != digest:
            raise OSError("incomplete copy")
        os.replace(part, dst)
    finally:
        part.unlink(missing_ok=True)


class Backups:
    def __init__(self, cfg: Config, store: Store, now: Callable[[], datetime], holders: list | None = None):
        self.cfg, self.store, self.now = cfg, store, now
        self.stores: list[Store] = [store]          # databases to migrate after a restore
        self.holders = holders if holders is not None else []  # modules that keep a database open
        self._depth = 0
        self._backup_error: str | None = None
        self._check_error: str | None = None
        self._drive_error: str | None = None

    @contextmanager
    def _still(self):
        """Lock taken and modules paused: nothing moves in data/ any more."""
        with self.store.lock:
            paused = []
            self._depth += 1
            try:
                if self._depth == 1:
                    for h in self.holders:
                        paused.append(h)
                        h.pause()
                yield
            finally:
                self._depth -= 1
                for h in reversed(paused):
                    h.resume()

    # --- creation -------------------------------------------------------

    def create(self, reason: str = "manuelle") -> Archive:
        with self._still():
            now = self.now()
            folder = self.cfg.backup_dir
            folder.mkdir(parents=True, exist_ok=True)
            path = self._free_name(folder, now, reason)
            part = path.with_suffix(".part")
            try:
                self._write(part, now)
                with tempfile.TemporaryDirectory() as tmp:
                    extract(part, Path(tmp), self.store.latest_version(), "skip")
                os.replace(part, path)
            finally:
                part.unlink(missing_ok=True)
            self._backup_error = None
            self._prune(folder, now)
        self._sync_drive()
        archive = parse(path)
        assert archive
        return archive

    @staticmethod
    def _free_name(folder: Path, now: datetime, reason: str) -> Path:
        stamp = now.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        taken = [a.serial for a in listing(folder) if a.name.startswith(f"joker-{stamp}")]
        serial = f"-{max(taken) + 1}" if taken else ""
        return folder / f"joker-{stamp}{serial}-{reason}.zip"

    def _write(self, part: Path, now: datetime):
        data, blobs = self.cfg.data_dir, part.parent / BLOBS
        blobs.mkdir(exist_ok=True)
        files: dict[str, str] = {}
        with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(part, "w", zipfile.ZIP_DEFLATED) as z:
            databases = []
            for p in sorted(data.rglob("*")):
                rel = p.relative_to(data).as_posix()
                top = is_top_level(rel)
                if not p.is_file() or p.is_symlink() or p.name == ".DS_Store" or p.suffix == ".part" \
                        or (top and p.name.endswith(("-wal", "-shm", "-journal"))):
                    continue
                if top and p.suffix in DATABASES:
                    snapshot = Path(tmp) / str(len(databases))
                    with closing(sqlite3.connect(p)) as src, closing(sqlite3.connect(snapshot)) as dst:
                        src.backup(dst)
                    files[rel] = sha256(snapshot)
                    databases.append(rel)
                    z.write(snapshot, f"data/{rel}")
                else:
                    files[rel] = digest = sha256(p)
                    if not (blobs / digest).exists():
                        copy_checked(p, blobs / digest, digest)
            z.writestr("manifest.json", json.dumps(
                {"app": "joker-study", "created_at": now.isoformat(), "schema_version": self.store.schema_version(),
                 "databases": databases, "files": files}, ensure_ascii=False, indent=1))

    @staticmethod
    def _prune(folder: Path, now: datetime):
        archives = listing(folder)
        keep = to_keep(archives, now)
        for a in archives:
            if a.name not in keep:
                a.path.unlink(missing_ok=True)
        try:
            used = {d for a in listing(folder) for d in Backups._digests(a.path)}
        except (OSError, ValueError, KeyError, zipfile.BadZipFile):
            return  # an unreadable archive: delete no file it might depend on
        for blob in (folder / BLOBS).glob("*"):
            if SHA.fullmatch(blob.name) and blob.name not in used:
                blob.unlink(missing_ok=True)

    @staticmethod
    def _digests(archive: Path) -> set[str]:
        with zipfile.ZipFile(archive) as z:
            manifest = json.loads(z.read("manifest.json"))
        return {d for rel, d in manifest["files"].items() if rel not in manifest["databases"]}

    # --- Google Drive ---------------------------------------------------

    def _drive_folder(self) -> Path | None:
        root = self.cfg.find_drive() if self.cfg.find_drive else None
        return root / DRIVE_FOLDER if root else None

    def _sync_drive(self):
        """Copy the latest local archive. A failure never prevents the local copy."""
        folder, local = self._drive_folder(), listing(self.cfg.backup_dir)
        self._drive_error = None
        if not folder or not local:
            return
        try:
            (folder / BLOBS).mkdir(parents=True, exist_ok=True)
            target = folder / local[0].name
            if not target.exists():
                for digest in self._digests(local[0].path):
                    if not (folder / BLOBS / digest).exists():
                        copy_checked(self.cfg.backup_dir / BLOBS / digest, folder / BLOBS / digest, digest)
                copy_checked(local[0].path, target, sha256(local[0].path))
                self._prune(folder, self.now())
        except (OSError, ValueError, KeyError, zipfile.BadZipFile) as e:
            self._drive_error = f"Copy to Google Drive failed: {getattr(e, 'strerror', None) or e}"

    # --- restore ---------------------------------------------------

    def restore(self, name: str, source: str) -> str:
        """Replace the data. Returns the name of the copy made just before (archive or folder)."""
        if not NAME.fullmatch(name):
            raise BackupError("Unknown backup name.")
        folder = self._drive_folder() if source == "drive" else self.cfg.backup_dir
        if not folder or not (folder / name).is_file():
            raise BackupError("Backup not found.")
        data = self.cfg.data_dir
        with self._still():
            work = Path(tempfile.mkdtemp(prefix=".restore-", dir=data.parent))
            try:
                incoming, previous = work / "new", work / "old"
                incoming.mkdir(mode=0o700)
                extract(folder / name, incoming, self.store.latest_version(), "copy")
                try:
                    saved = self.create("avant-restauration").name
                except (BackupError, sqlite3.DatabaseError):
                    # current data unreadable: keep the whole folder instead of an archive
                    saved = f"data-avant-restauration-{self.now():%Y%m%dT%H%M%S}"
                    previous = data.with_name(saved)
                os.replace(data, previous)
                try:
                    os.replace(incoming, data)
                    for store in self.stores:
                        store.migrate()
                except BaseException as e:
                    if data.exists():
                        shutil.rmtree(data)
                    os.replace(previous, data)
                    if isinstance(e, MigrationError):
                        raise BackupError(f"Restore cancelled, nothing changed. {e}") from e
                    raise
                return saved
            finally:
                shutil.rmtree(work, ignore_errors=True)

    # --- automatic ----------------------------------------------------

    def tick(self) -> bool:
        """Call regularly. Returns True if a backup was created."""
        created, latest = False, listing(self.cfg.backup_dir)
        if not latest or self.now() - latest[0].created_at >= DAY:
            try:
                self.create("auto")
                created = True
            except Exception as e:
                self._backup_error = f"Backup failed: {e}"
        else:
            self._sync_drive()
        verified = self._verified_at()
        if not verified or self.now() - verified >= WEEK or (created and self._check_error):
            try:
                self.check_latest()
            except BackupError:
                pass  # the error already shows in status()
        return created

    def check_latest(self):
        """Restore the latest archive into a throwaway folder, without touching the data."""
        latest = listing(self.cfg.backup_dir)
        if not latest:
            return
        try:
            with tempfile.TemporaryDirectory() as tmp:
                extract(latest[0].path, Path(tmp), self.store.latest_version(), "check")
        except BackupError as e:
            self._check_error = f"{latest[0].name} : {e}"
            raise
        self._check_error = None
        self._state_file.write_text(json.dumps({"verified_at": self.now().isoformat()}))

    @property
    def _state_file(self) -> Path:
        return self.cfg.backup_dir / "controle.json"

    def _verified_at(self) -> datetime | None:
        try:
            return datetime.fromisoformat(json.loads(self._state_file.read_text())["verified_at"])
        except (OSError, ValueError, KeyError):
            return None

    # --- status ---------------------------------------------------------

    def status(self) -> dict:
        def show(archives):
            return [{"name": a.name, "created_at": a.created_at.isoformat(), "reason": a.reason,
                     "size": a.path.stat().st_size} for a in archives]
        folder, local, verified = self._drive_folder(), listing(self.cfg.backup_dir), self._verified_at()
        remote = listing(folder) if folder else []
        missing = bool(local) and local[0].name not in {a.name for a in remote}
        state = "disabled"
        if self.cfg.find_drive:
            state = "absent" if not folder else "error" if self._drive_error or missing else "ok"
        return {
            "folder": str(self.cfg.backup_dir),
            "local": show(local),
            "drive": {"state": state, "error": self._drive_error, "archives": show(remote),
                      "folder": str(folder) if folder else None},
            "verified_at": verified.isoformat() if verified else None,
            "error": self._backup_error or self._check_error,
        }
