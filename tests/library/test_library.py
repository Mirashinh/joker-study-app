"""Import, folders, background reading, highlights, backup."""
import hashlib
import threading
import time

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.modules.library import pdf

HOST = "http://127.0.0.1:5055"


def test_import_keeps_one_copy_named_by_its_hash(lib, cfg, make_pdf):
    data = make_pdf([["Bonjour"], ["Au revoir"]])
    doc = lib.add(data, "Cours 1.pdf")
    assert (doc["title"], doc["pages"], doc["status"], doc["done"]) == ("Cours 1", 2, "ready", 2)
    again = lib.add(data, "Copie.pdf", wait=False).json()
    assert again["duplicate"] and again["id"] == doc["id"] and again["title"] == "Cours 1"
    files = list((cfg.data_dir / "modules" / "library" / "files").iterdir())
    assert [f.name for f in files] == [hashlib.sha256(data).hexdigest() + ".pdf"]
    assert lib.get(f"/documents/{doc['id']}/file").content == data


def test_folder_import_rebuilds_the_tree(lib, make_pdf):
    a = lib.add(make_pdf([["un"]]), "Algèbre/Semaine 1/a.pdf")
    b = lib.add(make_pdf([["deux"]]), "Algèbre/Semaine 1/b.pdf")
    tree = lib.get("/folders").json()
    assert [(f["name"], f["documents"]) for f in tree] == [("Algèbre", 0), ("Semaine 1", 2)]
    assert a["folder_id"] == b["folder_id"] == tree[1]["id"] and tree[1]["parent_id"] == tree[0]["id"]
    view = lib.get("/items", params={"folder": tree[1]["id"]}).json()
    assert [d["title"] for d in view["documents"]] == ["a", "b"]
    assert [p["name"] for p in view["path"]] == ["Algèbre", "Semaine 1"]


@pytest.mark.parametrize("path", ["../../x.pdf", "/etc/x.pdf", "A/../../x.pdf", "..\\x.pdf"])
def test_strange_paths_never_leave_the_library(lib, cfg, make_pdf, path):
    assert lib.add(make_pdf([["x"]]), path)["status"] == "ready"
    assert not list(cfg.data_dir.parent.glob("*.pdf")) and ".." not in str(lib.get("/folders").json())


@pytest.mark.parametrize("data, message", [(b"%PDF-1.4 empty", "damaged"), (b"some text", "not a PDF"), (b"", "not a PDF")])
def test_bad_files_are_refused_one_by_one(lib, cfg, data, message):
    r = lib.add(data)
    assert r.status_code == 400 and message in r.json()["detail"]
    assert not list((cfg.data_dir / "modules" / "library").glob("files/*"))


def test_protected_and_oversized_files(lib, make_pdf, monkeypatch):
    assert "password" in lib.add(make_pdf([["x"]], encrypt=True)).json()["detail"]
    monkeypatch.setattr("server.modules.library.library.MAX_BYTES", 100)
    r = lib.add(make_pdf([["x"]]))
    assert r.status_code == 413 and "too large" in r.json()["detail"]


def test_folders_rename_move_and_refuse_loops(lib):
    a = lib.post("/folders", json={"name": "A"}).json()["id"]
    b = lib.post("/folders", json={"name": "B", "parent_id": a}).json()["id"]
    assert lib.patch(f"/folders/{a}", json={"parent_id": b}).status_code == 400
    assert lib.patch(f"/folders/{a}", json={"parent_id": a}).status_code == 400
    assert lib.patch(f"/folders/{b}", json={"name": "C", "parent_id": None}).json()["name"] == "C"
    assert [f["parent_id"] for f in lib.get("/folders").json()] == [None, None]
    assert lib.post("/folders", json={"name": "C"}).status_code == 409
    assert lib.post("/folders", json={"name": " "}).status_code == 422
    assert lib.post("/folders", json={"name": "Z", "parent_id": 99}).status_code == 404


def test_document_rename_move_subject(lib, make_pdf):
    doc = lib.add(make_pdf([["x"]]))["id"]
    folder = lib.post("/folders", json={"name": "A"}).json()["id"]
    d = lib.patch(f"/documents/{doc}", json={"title": "Nouveau", "folder_id": folder, "subject_id": 3}).json()
    assert (d["title"], d["folder_id"], d["subject_id"]) == ("Nouveau", folder, 3)
    d = lib.patch(f"/documents/{doc}", json={"folder_id": None}).json()
    assert d["folder_id"] is None and d["subject_id"] == 3
    assert lib.patch(f"/documents/{doc}", json={"folder_id": 77}).status_code == 404


def test_new_documents_take_the_subject_of_their_folder(lib, make_pdf):
    folder = lib.post("/folders", json={"name": "A", "subject_id": 5}).json()["id"]
    assert lib.add(make_pdf([["x"]]), "sous/x.pdf", folder)["subject_id"] == 5


def test_deleting_a_folder_removes_its_content_and_files(lib, cfg, make_pdf):
    lib.add(make_pdf([["orphelin"]]), "A/B/x.pdf")
    top = lib.get("/folders").json()[0]["id"]
    assert lib.get(f"/folders/{top}/content").json() == {"documents": 1, "folders": 1}
    assert lib.delete(f"/folders/{top}").status_code == 204
    assert lib.get("/folders").json() == [] and lib.get("/search", params={"q": "orphelin"}).json()["results"] == []
    assert not list((cfg.data_dir / "modules" / "library" / "files").iterdir())


def test_last_page_and_recents(lib, clock, make_pdf):
    a = lib.add(make_pdf([["x"], ["y"]]), "a.pdf")["id"]
    b = lib.add(make_pdf([["z"]]), "b.pdf")["id"]
    assert lib.get("/recents").json() == []
    lib.patch(f"/documents/{a}", json={"last_page": 2})
    clock.advance(minutes=1)
    lib.patch(f"/documents/{b}", json={"last_page": 1})
    assert [r["href"] for r in lib.get("/recents").json()] == [f"/library/doc/{b}", f"/library/doc/{a}"]
    assert lib.get(f"/documents/{a}").json()["last_page"] == 2
    assert lib.patch(f"/documents/{a}", json={"last_page": 9}).json()["last_page"] == 2


def test_page_text_and_rectangles(lib, make_pdf):
    doc = lib.add(make_pdf([["Bonjour le monde"]]))["id"]
    page = lib.get(f"/documents/{doc}/pages/1").json()
    assert page["text"] == "Bonjour le monde" and page["lines"][0]["words"][1]["t"] == "le" and not page["ocr"]
    assert len(lib.get(f"/documents/{doc}/pages/1/rects", params={"start": 0, "end": 7}).json()) == 1
    assert lib.get(f"/documents/{doc}/pages/2").status_code == 404
    assert lib.get(f"/documents/{doc}/cover").content[:2] == b"\xff\xd8"


def test_page_is_available_before_it_is_indexed(lib, make_pdf, monkeypatch):
    gate = threading.Event()
    real = pdf.Document.read
    monkeypatch.setattr(pdf.Document, "read", lambda self, n, ocr=True: (ocr and gate.wait(5), real(self, n, ocr))[1])
    doc = lib.add(make_pdf([["Bonjour"]]), wait=False).json()["id"]
    assert lib.get(f"/documents/{doc}/pages/1").json()["text"] == "Bonjour"
    assert lib.get(f"/documents/{doc}").json()["status"] == "indexing"
    gate.set()
    lib.ready(doc)


def test_highlights(lib, make_pdf):
    doc = lib.add(make_pdf([["Bonjour le monde", "Une autre ligne"]]))["id"]
    h = lib.post(f"/documents/{doc}/highlights", json={"page": 1, "start": 8, "end": 26, "color": "jaune"}).json()
    assert h["text"] == "le monde\nUne autre" and len(h["rects"]) == 2 and h["note"] == ""
    h = lib.patch(f"/highlights/{h['id']}", json={"note": "à revoir", "color": "cyan"}).json()
    assert (h["note"], h["color"]) == ("à revoir", "cyan")
    assert lib.get(f"/documents/{doc}/highlights").json() == [h]
    assert lib.post(f"/documents/{doc}/highlights", json={"page": 1, "start": 0, "end": 3, "color": "beige"}).status_code == 422
    assert lib.post(f"/documents/{doc}/highlights", json={"page": 1, "start": 900, "end": 950, "color": "jaune"}).status_code == 400
    assert lib.delete(f"/highlights/{h['id']}").status_code == 204
    assert lib.get(f"/documents/{doc}/highlights").json() == []


def test_find_in_document_ignores_accents_and_line_breaks(lib, make_pdf):
    doc = lib.add(make_pdf([["Une matrice", "carrée inversible"], ["Matrice carree"], ["rien"]]))["id"]
    r = lib.get(f"/documents/{doc}/find", params={"q": "matrice  CARRÉE"}).json()
    assert [(h["page"], len(h["rects"])) for h in r["hits"]] == [(1, 2), (2, 1)] and r["total"] == 2
    assert lib.get(f"/documents/{doc}/find", params={"q": "%"}).json()["total"] == 0


def test_a_page_that_fails_is_flagged_and_the_rest_continues(lib, make_pdf, monkeypatch):
    real = pdf.Document.read

    def read(self, n, ocr=True):
        if n == 2:
            raise RuntimeError("page cassée")
        return real(self, n, ocr)
    monkeypatch.setattr(pdf.Document, "read", read)
    doc = lib.add(make_pdf([["un"], ["deux"], ["trois"]]))
    assert doc["status"] == "ready" and doc["doubtful"] == [2]


def test_missing_file_is_an_error_on_that_document_only(lib, cfg, make_pdf, monkeypatch):
    gate = threading.Event()
    real = pdf.Document.read
    monkeypatch.setattr(pdf.Document, "read", lambda self, n, ocr=True: (gate.wait(5), real(self, n, ocr))[1])
    first = lib.add(make_pdf([["un"]]), wait=False).json()["id"]
    second = lib.add(make_pdf([["deux"]] * 2), wait=False).json()
    (cfg.data_dir / "modules" / "library" / "files" / f"{second['sha']}.pdf").unlink()
    gate.set()
    assert lib.ready(first)["status"] == "ready"
    assert lib.ready(second["id"])["status"] == "failed" and "not found" in lib.ready(second["id"])["error"]


def test_interrupted_reading_resumes_after_a_restart(cfg, clock, ollama, make_pdf, monkeypatch):
    gate, seen, real = threading.Event(), [], pdf.Document.read

    def slow(self, n, ocr=True):
        seen.append(n)
        if n == 3 and not gate.is_set():
            gate.wait(0.5)
            raise SystemExit  # the app stops in the middle of a page
        return real(self, n, ocr)
    monkeypatch.setattr(pdf.Document, "read", slow)
    monkeypatch.setattr(threading, "excepthook", lambda a: None)
    files = {"file": ("a.pdf", make_pdf([[f"page {i}"] for i in range(5)]))}
    with TestClient(create_app(cfg, clock, only={"library"}, ollama_url=ollama.url), base_url=HOST) as c:
        doc = c.post("/api/library/documents", files=files, data={"path": "a.pdf"}).json()["id"]
        while 3 not in seen:
            time.sleep(0.01)
    gate.set()
    seen.clear()
    with TestClient(create_app(cfg, clock, only={"library"}, ollama_url=ollama.url), base_url=HOST) as c:
        while c.get(f"/api/library/documents/{doc}").json()["status"] != "ready":
            time.sleep(0.01)
        assert len(c.get("/api/library/search", params={"q": "page"}).json()["results"]) == 5
    assert seen == [3, 4, 5]


def test_worker_stops_with_the_app(cfg, clock, ollama):
    with TestClient(create_app(cfg, clock, only={"library"}, ollama_url=ollama.url), base_url=HOST):
        assert [t for t in threading.enumerate() if t.name == "library-reader"]
    assert not [t for t in threading.enumerate() if t.name == "library-reader"]


def test_backup_during_reading_then_restore(lib, make_pdf, monkeypatch):
    real = pdf.Document.read
    monkeypatch.setattr(pdf.Document, "read", lambda self, n, ocr=True: (time.sleep(0.01), real(self, n, ocr))[1])
    doc = lib.add(make_pdf([[f"mot{i}"] for i in range(30)]), wait=False).json()["id"]
    name = lib.http.post("/api/backups").json()["name"]
    lib.ready(doc)
    lib.delete(f"/documents/{doc}")
    assert lib.http.post("/api/backups/restore", json={"name": name, "source": "local"}).status_code == 200
    assert lib.ready(doc)["done"] == 30
    assert len(lib.get("/search", params={"q": "mot29"}).json()["results"]) == 1
    assert lib.get(f"/documents/{doc}/file").status_code == 200


def test_importing_again_repairs_a_missing_file(lib, cfg, make_pdf):
    data = make_pdf([["un"]])
    doc = lib.add(data)
    path = cfg.data_dir / "modules" / "library" / "files" / f"{doc['sha']}.pdf"
    path.unlink()
    assert lib.add(data)["id"] == doc["id"] and path.read_bytes() == data


def test_full_disk_is_a_readable_error_and_leaves_nothing(lib, cfg, make_pdf, monkeypatch):
    def full(*a): raise OSError(28, "No space left on device")
    monkeypatch.setattr("server.modules.library.library.shutil.copyfileobj", full)
    r = lib.add(make_pdf([["x"]]))
    assert r.status_code == 500 and "Copy failed" in r.json()["detail"]
    assert lib.get("/items").json()["documents"] == [] and not list((cfg.data_dir / "modules" / "library" / "files").iterdir())
