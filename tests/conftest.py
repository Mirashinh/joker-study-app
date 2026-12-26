from datetime import datetime, timedelta, timezone

import pytest

from server.config import Config


class Clock:
    def __init__(self):
        self.value = datetime(2026, 12, 26, 9, 0, tzinfo=timezone.utc)

    def __call__(self):
        return self.value

    def advance(self, **kw):
        self.value += timedelta(**kw)


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def drive(tmp_path):
    """Fake synced "My Drive" folder."""
    d = tmp_path / "GoogleDrive" / "Mon Drive"
    d.mkdir(parents=True)
    return d


@pytest.fixture
def cfg(tmp_path, drive):
    return Config(data_dir=tmp_path / "data", backup_dir=tmp_path / "backups",
                  find_drive=lambda: drive)
