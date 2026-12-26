import sqlite3

import pytest

from server.db import MigrationError, Store


def write(d, name, sql):
    d.mkdir(exist_ok=True)
    (d / name).write_text(sql)


def test_data_survives_reopening(cfg):
    with Store(cfg).connect() as db:
        db.execute("INSERT INTO subjects(name) VALUES ('Biologie')")
    with Store(cfg).connect() as db:
        assert [r["name"] for r in db.execute("SELECT name FROM subjects")] == ["Biologie"]


def test_error_inside_connect_rolls_back(cfg):
    store = Store(cfg)
    with pytest.raises(RuntimeError):
        with store.connect() as db:
            db.execute("INSERT INTO subjects(name) VALUES ('Perdue')")
            raise RuntimeError
    with store.connect() as db:
        assert db.execute("SELECT count(*) FROM subjects").fetchone()[0] == 0


def test_migrations_run_once_in_order(cfg, tmp_path):
    m = tmp_path / "m"
    write(m, "001_a.sql", "CREATE TABLE a(x);")
    Store(cfg, migrations=m)
    write(m, "002_b.sql", "INSERT INTO a VALUES (1);")
    Store(cfg, migrations=m)
    store = Store(cfg, migrations=m)
    with store.connect() as db:
        assert db.execute("SELECT count(*) FROM a").fetchone()[0] == 1
    assert store.schema_version() == 2


def test_failed_migration_leaves_database_unchanged(cfg, tmp_path):
    m = tmp_path / "m"
    write(m, "001_a.sql", "CREATE TABLE a(x);")
    Store(cfg, migrations=m)
    write(m, "002_bad.sql", "INSERT INTO a VALUES (1); INSERT INTO missing VALUES (1);")
    with pytest.raises(MigrationError):
        Store(cfg, migrations=m)
    db = sqlite3.connect(cfg.db_path)
    assert db.execute("SELECT count(*) FROM a").fetchone()[0] == 0
    assert db.execute("PRAGMA user_version").fetchone()[0] == 1


def test_hook_runs_before_migrating_existing_data_only(cfg, tmp_path):
    m = tmp_path / "m"
    calls = []
    write(m, "001_a.sql", "CREATE TABLE a(x);")
    Store(cfg, migrations=m, before_migrate=lambda s: calls.append(s.schema_version()))
    assert calls == []
    write(m, "002_b.sql", "CREATE TABLE b(x);")
    Store(cfg, migrations=m, before_migrate=lambda s: calls.append(s.schema_version()))
    assert calls == [1]


def test_database_from_a_newer_app_is_refused(cfg, tmp_path):
    m = tmp_path / "m"
    write(m, "001_a.sql", "CREATE TABLE a(x);")
    write(m, "002_b.sql", "CREATE TABLE b(x);")
    Store(cfg, migrations=m)
    (m / "002_b.sql").unlink()
    with pytest.raises(MigrationError):
        Store(cfg, migrations=m)
