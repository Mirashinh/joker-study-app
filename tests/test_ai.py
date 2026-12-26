import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from fastapi.testclient import TestClient

from server.ai import AI, AIUnavailable
from server.app import create_app
from server.db import Store


@pytest.fixture
def ollama():
    """Server that speaks like Ollama and keeps the requests received."""
    seen = []

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass

        def _send(self, lines):
            self.send_response(200)
            self.end_headers()
            for line in lines:
                self.wfile.write(json.dumps(line).encode() + b"\n")

        def do_GET(self):
            self._send([{"models": [{"name": "qwen2:7b"}, {"name": "embeddinggemma:latest"}]}])

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            seen.append((self.path, body))
            if self.path == "/api/embed":
                self._send([{"embeddings": [[float(len(t)), 1.0] for t in body["input"]]}])
            elif body["messages"][-1]["content"] == "panne":
                self._send([{"message": {"content": "Bon"}}, {"error": "out of memory"}])
            else:
                self._send([{"message": {"content": "Bon"}}, {"message": {"content": "jour"}}, {"done": True}])
    s = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{s.server_port}", seen
    s.shutdown()
    s.server_close()


def test_chat_streams_text(cfg, ollama):
    ai = AI(Store(cfg), ollama[0])
    assert list(ai.chat([{"role": "user", "content": "salut"}])) == ["Bon", "jour"]
    assert ollama[1][0][1]["model"] == "qwen2:7b"


def test_chat_error_midway_is_raised(cfg, ollama):
    with pytest.raises(AIUnavailable, match="out of memory"):
        list(AI(Store(cfg), ollama[0]).chat([{"role": "user", "content": "panne"}]))


def test_json_answers_pass_the_schema(cfg, ollama):
    schema = {"type": "object"}
    list(AI(Store(cfg), ollama[0]).chat([{"role": "user", "content": "x"}], schema=schema))
    assert ollama[1][0][1]["format"] == schema


def test_embed_returns_one_vector_per_text(cfg, ollama):
    assert AI(Store(cfg), ollama[0]).embed(["a", "bbb"]) == [[1.0, 1.0], [3.0, 1.0]]


def test_without_ollama_everything_else_works(cfg, clock):
    app = create_app(cfg, clock, ollama_url="http://127.0.0.1:9")
    with TestClient(app, base_url="http://127.0.0.1:5055") as c:
        assert c.get("/api/ai").json()["running"] is False
        assert c.get("/api/subjects").status_code == 200
    with pytest.raises(AIUnavailable, match="Ollama"):
        list(app.state.ai.chat([{"role": "user", "content": "x"}]))


def test_chosen_model_is_remembered(cfg, clock, ollama):
    with TestClient(create_app(cfg, clock, ollama_url=ollama[0]), base_url="http://127.0.0.1:5055") as c:
        s = c.get("/api/ai").json()
        assert s["chat_model"] == "qwen2:7b" and s["embed_model"] == "embeddinggemma:latest"
        assert c.put("/api/ai", json={"chat_model": "inconnu:1b"}).status_code == 400
        assert c.put("/api/ai", json={"chat_model": "embeddinggemma:latest"}).json()["chat_model"] == "embeddinggemma:latest"


def test_the_measured_model_is_preferred(monkeypatch):
    ai = AI(store=None)
    monkeypatch.setattr(ai, "_setting", lambda key: None)
    installed = ["qwen2:7b", "qwen3.5:9b", "qwen3-embedding:0.6b", "qwen3.5:4b"]
    assert ai._pick("ai.chat_model", installed, False) == "qwen3.5:4b"
    assert ai._pick("ai.chat_model", ["qwen2:7b", "qwen3.5:9b"], False) == "qwen3.5:9b"
    assert ai._pick("ai.embed_model", installed, True) == "qwen3-embedding:0.6b"


def test_the_user_choice_wins(monkeypatch):
    ai = AI(store=None)
    monkeypatch.setattr(ai, "_setting", lambda key: "qwen2:7b")
    assert ai._pick("ai.chat_model", ["qwen2:7b", "qwen3.5:4b"], False) == "qwen2:7b"
