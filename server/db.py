import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Callable

from .config import Config

MIGRATIONS = Path(__file__).parent / "migrations"


class MigrationError(Exception):
    pass


class DamagedData(Exception):
    pass


class Store:
    """Single access point to the database. The lock prevents writes during a backup or a restore."""

    def __init__(self, cfg: Config, migrations: Path | dict[str, str] | None = MIGRATIONS,
                 before_migrate: Callable[["Store"], None] | None = None,
                 path: Path | None = None, lock: threading.RLock | None = None):
        self.path = path or cfg.db_path
        self.lock = lock or threading.RLock()
        self._migrations = migrations or {}
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._check()
        if before_migrate and 0 < self.schema_version() < self.latest_version():
            before_migrate(self)
        self.migrate()

    def _open(self) -> sqlite3.Connection:
        db = sqlite3.connect(self.path, isolation_level=None, check_same_thread=False)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        return db

    def _check(self):
        db = self._open()
        try:
            ok = db.execute("PRAGMA quick_check").fetchone()[0] == "ok"
        except sqlite3.DatabaseError as e:
            raise DamagedData(str(e)) from e
        finally:
            db.close()
        if not ok:
            raise DamagedData("quick_check")

    @contextmanager
    def connect(self):
        """One transaction: committed on exit, rolled back on error."""
        with self.lock:
            db = self._open()
            try:
                db.execute("BEGIN IMMEDIATE")
                yield db
                db.execute("COMMIT")
            except BaseException:
                if db.in_transaction:
                    db.execute("ROLLBACK")
                raise
            finally:
                db.close()

    def schema_version(self) -> int:
        with self.lock:
            db = self._open()
            try:
                return db.execute("PRAGMA user_version").fetchone()[0]
            finally:
                db.close()

    def _steps(self) -> list[tuple[int, str]]:
        m = self._migrations
        if isinstance(m, Path):
            m = {p.name[:3]: p.read_text() for p in m.glob("[0-9][0-9][0-9]_*.sql")}
        return sorted((int(n), sql) for n, sql in m.items())

    def latest_version(self) -> int:
        return max((n for n, _ in self._steps()), default=0)

    def migrate(self):
        with self.lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            current = self.schema_version()
            if current > self.latest_version():
                raise MigrationError("This data comes from a newer version of the app.")
            db = self._open()
            try:
                for n, sql in self._steps():
                    if n <= current:
                        continue
                    try:
                        db.executescript(f"BEGIN;\n{sql}\nPRAGMA user_version = {n};\nCOMMIT;")
                    except sqlite3.Error as e:
                        if db.in_transaction:
                            db.execute("ROLLBACK")
                        raise MigrationError(f"Migration {n} of {self.path.name}: {e}") from e
            finally:
                db.close()
