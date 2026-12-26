"""Access to the local model through Ollama. Modules go through ctx.ai."""
import json
import urllib.error
import urllib.request
from typing import Iterator

from .db import Store

OLLAMA = "http://127.0.0.1:11434"
PREFERRED_CHAT = ("qwen3.5:4b", "qwen3.5:9b", "qwen2:7b")  # the 4b: as accurate as the others and faster on 38 questions
EMBED_HINTS = ("embed", "bge-")


class AIUnavailable(Exception):
    """Readable message, to be shown to the user as is."""


def is_embedder(name: str) -> bool:
    return any(h in name for h in EMBED_HINTS)


class AI:
    def __init__(self, store: Store, url: str = OLLAMA):
        self._store, self._url = store, url

    def _call(self, path: str, body: dict | None = None, timeout: float = 300):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self._url + path, data, {"Content-Type": "application/json"})
        try:
            return urllib.request.urlopen(req, timeout=timeout)
        except urllib.error.HTTPError as e:
            try:
                detail = json.load(e).get("error", str(e))
            except ValueError:
                detail = str(e)
            raise AIUnavailable(f"The local model refused the request: {detail}") from e
        except OSError as e:
            raise AIUnavailable("Ollama is not responding. Open the Ollama app, then try again.") from e

    def models(self) -> list[str]:
        with self._call("/api/tags", timeout=3) as r:
            return [m["name"] for m in json.load(r).get("models", [])]

    def _setting(self, key: str) -> str | None:
        with self._store.connect() as db:
            row = db.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else None

    def _pick(self, key: str, models: list[str], embed: bool) -> str | None:
        chosen = self._setting(key)
        if chosen in models:
            return chosen
        fits = [m for m in models if is_embedder(m) == embed]
        if not embed:
            for m in PREFERRED_CHAT:
                if m in fits:
                    return m
        return fits[0] if fits else None

    def status(self) -> dict:
        try:
            models = self.models()
        except AIUnavailable as e:
            return {"running": False, "error": str(e), "models": [], "chat_model": None, "embed_model": None}
        return {"running": True, "error": None, "models": models,
                "chat_model": self._pick("ai.chat_model", models, False),
                "embed_model": self._pick("ai.embed_model", models, True)}

    def choose(self, **chosen: str | None):
        models = self.models()
        for key, name in chosen.items():
            if name is None:
                continue
            if name not in models:
                raise AIUnavailable(f"The model {name} is not installed in Ollama.")
            with self._store.connect() as db:
                db.execute("INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                           (f"ai.{key}", name))

    def _need(self, key: str, embed: bool) -> str:
        name = self._pick(key, self.models(), embed)
        if not name:
            raise AIUnavailable("No " + ("search" if embed else "chat") + " model is installed in Ollama.")
        return name

    def chat(self, messages: list[dict], schema: dict | None = None, temperature: float = 0.3,
             context: int = 8192) -> Iterator[str]:
        """Text pieces as they are written. `schema` forces a JSON answer."""
        body = {"model": self._need("ai.chat_model", False), "messages": messages, "stream": True,
                "options": {"temperature": temperature, "num_ctx": context}}
        if body["model"].startswith("qwen3"):
            body["think"] = False
        if schema:
            body["format"] = schema
        with self._call("/api/chat", body) as r:
            for line in r:
                part = json.loads(line)
                if "error" in part:
                    raise AIUnavailable(f"The local model stopped: {part['error']}")
                if text := part.get("message", {}).get("content"):
                    yield text

    def embed(self, texts: list[str]) -> list[list[float]]:
        with self._call("/api/embed", {"model": self._need("ai.embed_model", True), "input": texts}) as r:
            return json.load(r)["embeddings"]
