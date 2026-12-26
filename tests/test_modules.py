"""Contract between the app and its modules, checked with a real small trial module."""
import sys

import pytest
from fastapi.testclient import TestClient

from server.app import create_app

HOST = "http://127.0.0.1:5055"

MODULE = '''
from fastapi import APIRouter

class Demo:
    def __init__(self, ctx):
        self.ctx = ctx
        self.store = ctx.open_store({"001": "CREATE TABLE t(x);"})
        self.router = APIRouter()
        ctx.provide("demo.count", self.count)

        @self.router.post("/items", status_code=201)
        def add():
            with self.store.connect() as db:
                db.execute("INSERT INTO t VALUES (1)")
            return {"count": self.count()}

    def count(self):
        with self.store.connect() as db:
            return db.execute("SELECT count(*) FROM t").fetchone()[0]

def create(ctx):
    return Demo(ctx)
'''


@pytest.fixture
def package(tmp_path, monkeypatch):
    root = tmp_path / "demo_modules"
    (root / "demo").mkdir(parents=True)
    (root / "__init__.py").touch()
    (root / "demo" / "__init__.py").write_text(MODULE)
    monkeypatch.syspath_prepend(tmp_path)
    yield "demo_modules"
    for name in [m for m in sys.modules if m.startswith("demo_modules")]:
        del sys.modules[name]


def test_module_gets_its_own_routes_and_database(cfg, clock, package):
    app = create_app(cfg, clock, modules_package=package)
    with TestClient(app, base_url=HOST) as c:
        assert c.post("/api/demo/items").json() == {"count": 1}
        assert c.get("/api/health").json()["modules"] == ["demo"]
    assert (cfg.data_dir / "modules" / "demo" / "demo.db").exists()


def test_module_data_follows_a_restore(cfg, clock, package):
    with TestClient(create_app(cfg, clock, modules_package=package), base_url=HOST) as c:
        c.post("/api/demo/items")
        name = c.post("/api/backups").json()["name"]
        c.post("/api/demo/items")
        c.post("/api/backups/restore", json={"name": name, "source": "local"})
        assert c.post("/api/demo/items").json() == {"count": 2}


def test_broken_module_does_not_stop_the_others(cfg, clock, package, tmp_path):
    (tmp_path / package / "casse").mkdir()
    (tmp_path / package / "casse" / "__init__.py").write_text("raise RuntimeError('boum')")
    with TestClient(create_app(cfg, clock, modules_package=package), base_url=HOST) as c:
        assert c.post("/api/demo/items").status_code == 201
        assert c.get("/api/health").json()["broken"] == {"casse": "RuntimeError : boum"}


def test_service_from_an_absent_module_is_a_clear_error(cfg, clock, package):
    from server.context import ServiceMissing
    app = create_app(cfg, clock, modules_package=package)
    assert app.state.services["demo.count"]() == 0
    with pytest.raises(ServiceMissing):
        app.state.call("cards.propose")
