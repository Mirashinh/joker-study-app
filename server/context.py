"""Contract between the app and its modules. A module only knows this file, never another module.

server/modules/<id>/__init__.py must define `create(ctx) -> module`, where `module` has:
  router            an APIRouter, mounted under /api/<id>
  pause(), resume() optional: close then reopen whatever stays open (backup, restore)
"""
import importlib
import pkgutil
import threading
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from .ai import AI
from .backup import Backups
from .config import Config
from .db import Store


class ServiceMissing(Exception):
    pass


@dataclass
class Context:
    id: str
    cfg: Config
    now: Callable[[], datetime]          # always UTC; use this instead of datetime.now()
    lock: threading.RLock                # take it for any write outside open_store()
    ai: AI
    _backups: Backups
    _services: dict[str, Callable]

    @property
    def data_dir(self) -> Path:
        """The module's folder. Everything in it is backed up."""
        path = self.cfg.data_dir / "modules" / self.id
        path.mkdir(parents=True, exist_ok=True)
        return path

    def open_store(self, migrations: Path | dict[str, str]) -> Store:
        """The module's SQLite database. A backup is made before each migration."""
        store = Store(self.cfg, migrations, lambda _: self._backups.create("avant-migration"),
                      path=self.data_dir / f"{self.id}.db", lock=self.lock)
        self._backups.stores.append(store)
        return store

    def provide(self, name: str, fn: Callable):
        """Offer a service to other modules, named "<id>.<action>"."""
        self._services[name] = fn

    def call(self, name: str, *args, **kw) -> Any:
        return call(self._services, name, *args, **kw)


def call(services: dict[str, Callable], name: str, *args, **kw):
    if name not in services:
        raise ServiceMissing(f"The “{name.split('.')[0]}” module is not available.")
    return services[name](*args, **kw)


@dataclass
class Loaded:
    modules: dict[str, Any] = field(default_factory=dict)
    broken: dict[str, str] = field(default_factory=dict)


def load_modules(package: str, make: Callable[[str], Context], only: set[str] | None) -> Loaded:
    """Load each module separately: one broken module does not stop the others."""
    out = Loaded()
    root = importlib.import_module(package)
    for info in pkgutil.iter_modules(root.__path__):
        if only and info.name not in only:
            continue
        try:
            out.modules[info.name] = importlib.import_module(f"{package}.{info.name}").create(make(info.name))
        except Exception as e:
            out.broken[info.name] = f"{type(e).__name__} : {e}"
    return out
