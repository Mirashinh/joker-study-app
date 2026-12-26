"""ANKI_TEST_MODE is read once by the engine, before it first opens: it removes the randomness of the
intervals, as in Anki's own tests, so that two collections can be compared."""
import os

os.environ["ANKI_TEST_MODE"] = "1"

import io
import json

import pytest
from anki._backend import RustBackend
from anki.collection import Collection
from fastapi.testclient import TestClient
from PIL import Image

from server.app import create_app

HOST = "http://127.0.0.1:5055"


def open_collection(path) -> Collection:
    return Collection(str(path), backend=RustBackend(langs=["en"]))


def png(color="white", size=(400, 300)) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, "PNG")
    return out.getvalue()


def age(col: Collection, days: int):
    """Pretend everything happened `days` days earlier. Reopens the collection: Anki keeps the day in memory."""
    secs = days * 86400
    col.db.execute("update col set crt = crt - ?", secs)
    col.db.execute("update revlog set id = id - ?", secs * 1000)
    col.db.execute("update cards set due = due - ? where queue = 1", secs)
    for cid, data in col.db.all("select id, data from cards where data != ''"):
        d = json.loads(data)
        if "lrt" in d:
            d["lrt"] -= secs
            col.db.execute("update cards set data = ? where id = ?", json.dumps(d), cid)
    col.close()
    col.reopen()


@pytest.fixture
def col(tmp_path):
    c = open_collection(tmp_path / "direct.anki2")
    c.set_config("fsrs", True)
    yield c
    if c.db:
        c.close()


@pytest.fixture
def client(cfg, clock):
    with TestClient(create_app(cfg, clock, only={"cards"}), base_url=HOST) as c:
        assert c.get("/api/health").json()["broken"] == {}
        yield c
