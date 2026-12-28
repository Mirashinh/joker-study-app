"""Sample PDFs made here: no real course in the repository."""
import io
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from fastapi.testclient import TestClient

from server.app import create_app

HOST = "http://127.0.0.1:5055"


def write_pdf(pages, outline=(), rotate=0, encrypt=False) -> bytes:
    """Pages of text or tuples (text, size) and (text, size, x, y)."""
    objs = ["<< /Type /Catalog /Pages 2 0 R {} >>", None,
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"]
    kids = []
    for lines in pages:
        y, out = 780, []
        for line in lines:
            if isinstance(line, tuple) and len(line) == 4:
                text, size, x, baseline = line
            else:
                text, size = line if isinstance(line, tuple) else (line, 11)
                y -= size * 1.4
                x, baseline = 60, y
            safe = text.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)")
            out.append(f"BT /F1 {size} Tf {x} {baseline:.1f} Td ({safe}) Tj ET")
        body = "\n".join(out)
        objs.append(f"<< /Length {len(body.encode('cp1252'))} >>\nstream\n{body}\nendstream")
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate {rotate} "
                    f"/Resources << /Font << /F1 3 0 R >> >> /Contents {len(objs)} 0 R >>")
        kids.append(len(objs))
    objs[1] = f"<< /Type /Pages /Count {len(kids)} /Kids [{' '.join(f'{k} 0 R' for k in kids)}] >>"
    root = ""
    if outline:
        first = len(objs) + 2
        root = f"/Outlines {len(objs) + 1} 0 R"
        objs.append(f"<< /Type /Outlines /First {first} 0 R /Last {first + len(outline) - 1} 0 R /Count {len(outline)} >>")
        for i, (title, page) in enumerate(outline):
            near = (f"/Prev {first + i - 1} 0 R " if i else "") + (f"/Next {first + i + 1} 0 R" if i < len(outline) - 1 else "")
            objs.append(f"<< /Title ({title}) /Parent {first - 1} 0 R {near} /Dest [{kids[page - 1]} 0 R /Fit] >>")
    objs[0] = objs[0].format(root)
    trailer = f"/Size {len(objs) + 2} /Root 1 0 R"
    if encrypt:  # false keys: no password works, like a real protected PDF
        objs.append(f"<< /Filter /Standard /V 1 /R 2 /P -4 /O <{'11' * 32}> /U <{'22' * 32}> >>")
        trailer += f" /Encrypt {len(objs)} 0 R /ID [<{'33' * 16}> <{'33' * 16}>]"
    out, at = io.BytesIO(b""), []
    out.write(b"%PDF-1.4\n")
    for i, o in enumerate(objs, 1):
        at.append(out.tell())
        out.write(f"{i} 0 obj\n{o}\nendobj\n".encode("cp1252"))
    start = out.tell()
    out.write(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode())
    out.writelines(f"{a:010d} 00000 n \n".encode() for a in at)
    out.write(f"trailer << {trailer} >>\nstartxref\n{start}\n%%EOF".encode())
    return out.getvalue()


@pytest.fixture
def make_pdf():
    return write_pdf


@pytest.fixture
def pdf_file(tmp_path):
    def write(*a, name="essai.pdf", **kw):
        path = tmp_path / name
        path.write_bytes(write_pdf(*a, **kw))
        return path
    return write


class FakeOllama:
    """Speaks like Ollama. `answer` is the text returned, `embedder` the installed search model."""

    def __init__(self):
        self.answer, self.translation, self.embedder = "Une réponse [P1].", "", None
        self.chats, self.embeds, self.delay = [], [], 0.0
        fake = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a): pass

            def do_GET(self):
                names = ["qwen2:7b"] + ([fake.embedder] if fake.embedder else [])
                self._send([{"models": [{"name": n} for n in names]}])

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                if self.path == "/api/embed":
                    fake.embeds.append(body)
                    return self._send([{"embeddings": [fake.vector(t) for t in body["input"]]}])
                fake.chats.append(body)
                text = json.dumps({"query": fake.translation}) if body.get("format") else fake.answer
                if callable(text):
                    text = text(body)
                self._send([{"message": {"content": text[i:i + 3]}} for i in range(0, len(text), 3)] + [{"done": True}])

            def _send(self, lines):
                self.send_response(200)
                self.end_headers()
                try:
                    for line in lines:
                        self.wfile.write(json.dumps(line).encode() + b"\n")
                        self.wfile.flush()
                        time.sleep(fake.delay)
                except OSError:
                    pass  # the app cut the answer
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, args=(0.02,), daemon=True).start()

    @staticmethod
    def vector(text):
        """Two known meanings: what is about animals, and the rest."""
        animal = any(w in text.lower() for w in ("chat", "félin", "tigre"))
        return [1.0, 0.0, 0.1] if animal else [0.0, 1.0, 0.1]


@pytest.fixture
def ollama():
    fake = FakeOllama()
    yield fake
    fake.server.shutdown()
    fake.server.server_close()


class Client:
    """Client of the library API, with the usual gestures."""

    def __init__(self, http):
        self.http = http

    def __getattr__(self, verb):
        return lambda path, **kw: getattr(self.http, verb)(f"/api/library{path}", **kw)

    def add(self, data, path="cours.pdf", folder=None, wait=True):
        form = {"path": path} | ({"folder_id": str(folder)} if folder else {})
        r = self.http.post("/api/library/documents", files={"file": (path.split("/")[-1], data)}, data=form)
        if r.status_code >= 400 or not wait:
            return r
        return self.ready(r.json()["id"])

    def ready(self, doc):
        for _ in range(600):
            d = self.http.get(f"/api/library/documents/{doc}").json()
            if d["status"] != "indexing":
                return d
            time.sleep(0.02)
        raise AssertionError("lecture trop longue")

    def ask(self, thread, text):
        r = self.http.post(f"/api/library/threads/{thread}/messages", json={"text": text})
        assert r.status_code == 200, r.text
        return [json.loads(line) for line in r.text.splitlines()]


@pytest.fixture
def lib(cfg, clock, ollama, monkeypatch):
    monkeypatch.setattr("server.modules.library.worker.POLL", 0.05)
    app = create_app(cfg, clock, only={"library"}, ollama_url=ollama.url)
    with TestClient(app, base_url=HOST) as http:
        assert http.get("/api/health").json()["broken"] == {}
        client = Client(http)
        client.app = app
        yield client
