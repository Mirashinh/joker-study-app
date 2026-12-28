import os
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

ROOT = Path(__file__).resolve().parent.parent
PORT = 5055


def find_google_drive() -> Path | None:
    """The "My Drive" folder created by Google Drive for desktop, if any."""
    home = Path.home()
    for account in sorted((home / "Library/CloudStorage").glob("GoogleDrive-*")):
        for name in ("Mon Drive", "My Drive", "Mijn Drive"):
            if (account / name).is_dir():
                return account / name
    return None


@dataclass
class Config:
    data_dir: Path = ROOT / "data"
    backup_dir: Path = Path.home() / "Documents" / "Joker Study Backups"
    find_drive: Callable[[], Path | None] | None = find_google_drive
    images: Path | None = None
    theme_defaults: Path | None = None

    @property
    def db_path(self) -> Path:
        return self.data_dir / "app.db"

    @property
    def theme_dir(self) -> Path:
        return self.images or self.data_dir.parent / "theme"


def from_env() -> tuple[Config, int, set[str] | None]:
    """Trial settings: JOKER_SANDBOX isolates data and backups, JOKER_PORT, JOKER_MODULES=focus,cards."""
    legacy = ROOT / "data"
    support = Path.home() / "Library" / "Application Support" / "Joker Study"
    existing = legacy.is_dir() and not legacy.is_symlink() and legacy.stat().st_uid == os.getuid()
    cfg = Config(
        legacy if existing else support / "Data",
        Path.home() / "Documents" / "Joker Study Backups" if existing else support / "Backups",
        None, support / "Theme", ROOT / "theme",
    )
    if sandbox := os.environ.get("JOKER_SANDBOX"):
        root = Path(sandbox)
        cfg = Config(root / "data", root / "backups", lambda: None, ROOT / "theme")
    only = {m for m in os.environ.get("JOKER_MODULES", "").split(",") if m} or None
    return cfg, int(os.environ.get("JOKER_PORT", PORT)), only
