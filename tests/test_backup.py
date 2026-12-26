import json
import shutil
import zipfile
from datetime import timedelta

import pytest

from server.backup import BackupError, Backups
from server.db import Store


@pytest.fixture
def store(cfg):
    s = Store(cfg)
    with s.connect() as db:
        db.executemany("INSERT INTO subjects(name) VALUES (?)", [("Biologie",), ("Maths",)])
    (cfg.data_dir / "files").mkdir()
    (cfg.data_dir / "files" / "cours.pdf").write_bytes(b"%PDF contenu")
    return s


@pytest.fixture
def backups(cfg, store, clock):
    return Backups(cfg, store, clock)


def subjects(store):
    with store.connect() as db:
        return [r["name"] for r in db.execute("SELECT name FROM subjects ORDER BY id")]


def damage(store, cfg):
    with store.connect() as db:
        db.execute("DELETE FROM subjects")
    (cfg.data_dir / "files" / "cours.pdf").unlink()


@pytest.mark.parametrize("source", ["local", "drive"])
def test_restore_brings_back_rows_and_files(cfg, store, backups, source):
    name = backups.create().name
    damage(store, cfg)
    if source == "drive":
        shutil.rmtree(cfg.backup_dir)
    backups.restore(name, source)
    assert subjects(store) == ["Biologie", "Maths"]
    assert (cfg.data_dir / "files" / "cours.pdf").read_bytes() == b"%PDF contenu"


def test_restore_works_after_losing_the_whole_data_folder(cfg, store, clock):
    name = Backups(cfg, store, clock).create().name
    shutil.rmtree(cfg.data_dir)
    fresh = Store(cfg)
    Backups(cfg, fresh, clock).restore(name, "local")
    assert subjects(fresh) == ["Biologie", "Maths"]


def test_restore_first_saves_current_data(store, backups, clock):
    old = backups.create().name
    clock.advance(minutes=5)
    with store.connect() as db:
        db.execute("INSERT INTO subjects(name) VALUES ('Chimie')")
    saved = backups.restore(old, "local")
    assert subjects(store) == ["Biologie", "Maths"]
    clock.advance(minutes=5)
    backups.restore(saved, "local")
    assert subjects(store) == ["Biologie", "Maths", "Chimie"]


def corrupt_bytes(p):
    b = bytearray(p.read_bytes())
    mid = len(b) // 3
    b[mid:mid + 40] = b"\0" * 40
    p.write_bytes(b)


def rewrite(p, change):
    with zipfile.ZipFile(p) as z:
        items = {n: z.read(n) for n in z.namelist()}
    change(items)
    with zipfile.ZipFile(p, "w") as z:
        for n, b in items.items():
            z.writestr(n, b)


def swap_database(items):
    items["data/app.db"] = b"autre"


def drop_database(items):
    del items["data/app.db"]


def escape_folder(items):
    m = json.loads(items["manifest.json"])
    m["files"]["../evil.txt"] = m["files"]["files/cours.pdf"]
    items["manifest.json"] = json.dumps(m).encode()


def the_blob(p):
    return next(f for f in (p.parent / "fichiers").iterdir() if f.is_file())


@pytest.mark.parametrize("break_it", [
    corrupt_bytes, lambda p: p.write_bytes(b""), lambda p: rewrite(p, swap_database),
    lambda p: rewrite(p, drop_database), lambda p: rewrite(p, escape_folder),
    lambda p: the_blob(p).write_bytes(b"autre"), lambda p: the_blob(p).unlink()],
    ids=["bytes", "empty", "content", "missing-database", "outside-folder", "file-changed", "file-missing"])
def test_damaged_archive_is_refused_and_data_untouched(cfg, store, backups, break_it):
    name = backups.create().name
    break_it(cfg.backup_dir / name)
    with store.connect() as db:
        db.execute("INSERT INTO subjects(name) VALUES ('Après')")
    with pytest.raises(BackupError):
        backups.restore(name, "local")
    assert subjects(store) == ["Biologie", "Maths", "Après"]
    assert not (cfg.data_dir.parent / "evil.txt").exists()


def test_archive_from_a_newer_app_is_refused(cfg, store, backups):
    name = backups.create().name

    def bump(items):
        m = json.loads(items["manifest.json"])
        m["schema_version"] = 999
        items["manifest.json"] = json.dumps(m).encode()
    rewrite(cfg.backup_dir / name, bump)
    with pytest.raises(BackupError, match="newer"):
        backups.restore(name, "local")


@pytest.mark.parametrize("name", ["../app.db", "autre.zip", "/etc/passwd", ""])
def test_only_our_archive_names_are_accepted(backups, name):
    with pytest.raises(BackupError):
        backups.restore(name, "local")


def test_backup_while_a_write_is_pending_is_consistent(cfg, store, backups):
    import sqlite3
    other = sqlite3.connect(cfg.db_path)
    other.execute("INSERT INTO subjects(name) VALUES ('Non validée')")
    name = backups.create().name
    other.rollback()
    other.close()
    backups.restore(name, "local")
    assert subjects(store) == ["Biologie", "Maths"]


def test_missing_drive_keeps_local_copy_and_says_so(cfg, store, clock):
    cfg.find_drive = lambda: None
    b = Backups(cfg, store, clock)
    assert (cfg.backup_dir / b.create().name).exists()
    assert b.status()["drive"]["state"] == "absent"


def test_drive_failure_keeps_local_copy_and_reports_error(cfg, store, clock, drive):
    blocker = drive / "Joker Study Backups"
    blocker.write_text("un fichier à la place du dossier")
    b = Backups(cfg, store, clock)
    assert (cfg.backup_dir / b.create().name).exists()
    assert b.status()["drive"]["state"] == "error"
    assert b.status()["drive"]["error"]


def test_drive_connected_later_receives_latest_archive(cfg, store, clock, drive):
    cfg.find_drive = lambda: None
    b = Backups(cfg, store, clock)
    name = b.create().name
    cfg.find_drive = lambda: drive
    clock.advance(minutes=10)
    assert b.tick() is False
    assert (drive / "Joker Study Backups" / name).exists()
    assert b.status()["drive"]["state"] == "ok"


def test_tick_backs_up_when_older_than_a_day(backups, clock):
    assert backups.tick() is True
    clock.advance(hours=23)
    assert backups.tick() is False
    clock.advance(hours=2)
    assert backups.tick() is True
    assert len(backups.status()["local"]) == 2


def test_failed_backup_is_reported_then_cleared(cfg, store, clock):
    cfg.backup_dir.write_text("pas un dossier")
    b = Backups(cfg, store, clock)
    assert b.tick() is False
    assert b.status()["error"]
    cfg.backup_dir.unlink()
    assert b.tick() is True
    assert b.status()["error"] is None


def test_retention_keeps_7_days_4_weeks_6_months(cfg, backups, clock):
    for _ in range(400):
        backups.create()
        clock.advance(days=1)
    dates = [b["created_at"][:10] for b in backups.status()["local"]]
    assert len(dates) <= 7 + 4 + 6
    newest = clock.value - timedelta(days=1)
    assert dates[:7] == [(newest - timedelta(days=i)).strftime("%Y-%m-%d") for i in range(7)]
    assert len({d[:7] for d in dates}) == 6


def test_retention_never_deletes_foreign_files(cfg, backups, clock):
    cfg.backup_dir.mkdir(parents=True, exist_ok=True)
    mine = cfg.backup_dir / "mes photos.zip"
    mine.write_text("x")
    for _ in range(40):
        backups.create()
        clock.advance(days=1)
    assert mine.exists()


def test_weekly_check_restores_apart_and_flags_damage(cfg, store, backups, clock):
    backups.tick()
    assert backups.status()["verified_at"]
    name = backups.status()["local"][0]["name"]
    clock.advance(days=7, minutes=1)
    corrupt_bytes(cfg.backup_dir / name)
    with pytest.raises(BackupError):
        backups.check_latest()
    assert "Damaged" in backups.status()["error"]
    assert subjects(store) == ["Biologie", "Maths"]


def test_two_backups_in_the_same_second_are_both_kept(backups):
    assert backups.create().name != backups.create().name


def test_large_files_are_copied_once_and_removed_when_unused(cfg, store, backups, clock):
    for _ in range(3):
        backups.create()
        clock.advance(days=1)
    blobs = cfg.backup_dir / "fichiers"
    assert len(list(blobs.iterdir())) == 1
    (cfg.data_dir / "files" / "cours.pdf").unlink()
    for _ in range(250):
        backups.create()
        clock.advance(days=1)
    assert list(blobs.iterdir()) == []


def test_module_databases_are_backed_up_too(cfg, store, backups):
    other = Store(cfg, path=cfg.data_dir / "modules" / "focus" / "focus.db", migrations=None)
    with other.connect() as db:
        db.execute("CREATE TABLE t(x)")
        db.execute("INSERT INTO t VALUES (42)")
    name = backups.create().name
    with other.connect() as db:
        db.execute("DELETE FROM t")
    backups.restore(name, "local")
    with other.connect() as db:
        assert db.execute("SELECT x FROM t").fetchone()[0] == 42


def test_modules_are_paused_during_backup_and_restore(cfg, store, clock):
    seen = []

    class Holder:
        """Like the Anki engine: keeps its database open and locked."""
        def pause(self):
            seen.append("pause")

        def resume(self):
            seen.append("resume")
    b = Backups(cfg, store, clock, holders=[Holder()])
    name = b.create().name
    assert seen == ["pause", "resume"]
    seen.clear()
    b.restore(name, "local")
    assert seen[0] == "pause" and seen[-1] == "resume"
    assert seen.count("pause") == seen.count("resume")


def test_modules_resume_even_when_backup_fails(cfg, store, clock):
    seen = []

    class Holder:
        def pause(self): seen.append("pause")
        def resume(self): seen.append("resume")
    cfg.backup_dir.write_text("pas un dossier")
    with pytest.raises(OSError):
        Backups(cfg, store, clock, holders=[Holder()]).create()
    assert seen.count("pause") == seen.count("resume")


def test_restore_still_possible_when_current_data_is_damaged(cfg, store, backups, clock):
    name = backups.create().name
    clock.advance(minutes=1)
    cfg.db_path.write_bytes(b"abime" * 1000)
    assert backups.restore(name, "local").startswith("data-avant-restauration-")
    assert subjects(store) == ["Biologie", "Maths"]
    kept = next(cfg.data_dir.parent.glob("data-avant-restauration-*"))
    assert (kept / "app.db").read_bytes().startswith(b"abime")


def test_module_schema_from_the_future_cancels_the_restore(cfg, store, backups, clock):
    path = cfg.data_dir / "modules" / "focus" / "focus.db"
    Store(cfg, path=path, migrations={"001": "CREATE TABLE t(x);", "002": "CREATE TABLE u(x);"})
    name = backups.create().name
    clock.advance(minutes=1)
    shutil.rmtree(path.parent)
    backups.stores.append(Store(cfg, path=path, migrations={"001": "CREATE TABLE t(x);"}))
    with store.connect() as db:
        db.execute("INSERT INTO subjects(name) VALUES ('Après')")
    with pytest.raises(BackupError, match="newer"):
        backups.restore(name, "local")
    assert subjects(store) == ["Biologie", "Maths", "Après"]


@pytest.mark.parametrize("name", ["photo.db", "deck.anki2", "x.db2", "note-wal", "son-journal"])
def test_user_file_named_like_a_database_is_kept_as_is(cfg, store, backups, name):
    media = cfg.data_dir / "modules" / "cards" / "collection.media"
    media.mkdir(parents=True)
    (media / name).write_bytes(b"une image, pas une base")
    archive = backups.create().name
    (media / name).unlink()
    backups.restore(archive, "local")
    assert (media / name).read_bytes() == b"une image, pas une base"
