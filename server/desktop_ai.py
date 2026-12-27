"""Run the models shipped with the Mac app, on private Unix sockets."""

import http.client
import json
import socket
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from .ai import AI, AIUnavailable

CHAT = "qwen2.5-0.5b-local"
EMBED = "qwen3-embedding-0.6b-local"
WEIGHTS = {
    CHAT: "qwen2.5-0.5b-instruct-q4_k_m.gguf",
    EMBED: "Qwen3-Embedding-0.6B-Q8_0.gguf",
}


class LocalConnection(http.client.HTTPConnection):
    def __init__(self, path: Path, timeout: float = 120):
        super().__init__("localhost", timeout=timeout)
        self.path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.settimeout(self.timeout)
        self.sock.connect(str(self.path))


class BundledAI(AI):
    def __init__(self, store, resources: Path):
        super().__init__(store)
        self._weights = resources / "Models"
        self._engine = resources.parent / "Frameworks" / "Inference" / "llama-server"
        self._scratch = tempfile.TemporaryDirectory(prefix="joker-ai-")
        self._lock = threading.Lock()
        self._processes: dict[str, subprocess.Popen] = {}
        self._closed = False

    def models(self) -> list[str]:
        if not self._engine.is_file():
            raise AIUnavailable("The built-in AI files are missing. Reinstall Joker Study.")
        return [model for model, filename in WEIGHTS.items() if (self._weights / filename).is_file()]

    def _ready(self, model: str) -> Path:
        path = Path(self._scratch.name) / ("embed.sock" if model == EMBED else "chat.sock")
        with self._lock:
            if self._closed:
                raise AIUnavailable("Joker Study is closing.")
            process = self._processes.get(model)
            if process is None or process.poll() is not None:
                path.unlink(missing_ok=True)
                args = [
                    str(self._engine), "--host", str(path), "--no-webui", "--no-webui-mcp-proxy",
                    "--model", str(self._weights / WEIGHTS[model]), "--alias", model,
                    "--ctx-size", "8192", "--parallel", "1", "--gpu-layers", "all", "--log-disable",
                ]
                if model == EMBED:
                    args += ["--embedding", "--pooling", "last", "--batch-size", "8192", "--ubatch-size", "8192"]
                try:
                    process = subprocess.Popen(args, stdin=subprocess.DEVNULL,
                                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                except OSError as e:
                    raise AIUnavailable("The built-in AI could not start.") from e
                self._processes[model] = process

        deadline = time.monotonic() + 45
        while process.poll() is None and time.monotonic() < deadline:
            connection = LocalConnection(path, timeout=1)
            try:
                connection.request("GET", "/health")
                with connection.getresponse() as response:
                    if response.status == 200:
                        return path
            except (OSError, http.client.HTTPException):
                pass
            finally:
                connection.close()
            time.sleep(0.2)
        raise AIUnavailable("The built-in AI could not load its model. Restart Joker Study and try again.")

    def _request(self, model: str, route: str, body: dict, decoder):
        connection = LocalConnection(self._ready(model))
        try:
            connection.request("POST", route, json.dumps(body), {"Content-Type": "application/json"})
            with connection.getresponse() as response:
                if response.status != 200:
                    raise AIUnavailable(f"The built-in AI could not complete the request (HTTP {response.status}).")
                yield from decoder(response)
        except (OSError, http.client.HTTPException, ValueError, KeyError) as e:
            raise AIUnavailable("The built-in AI stopped before the request was complete.") from e
        finally:
            connection.close()

    def chat(self, messages, schema=None, temperature=0.3, context=8192):
        model = self._need("ai.chat_model", False)
        body = {"model": model, "messages": messages, "stream": True,
                "temperature": temperature, "max_tokens": 768}
        if schema:
            body["response_format"] = {"type": "json_schema", "json_schema": {"name": "answer", "schema": schema}}

        def decode(response):
            for line in response:
                if not line.startswith(b"data: "):
                    continue
                data = line[6:].strip()
                if data == b"[DONE]":
                    return
                part = json.loads(data)
                if "error" in part:
                    raise AIUnavailable("The built-in AI interrupted the answer.")
                for choice in part.get("choices", []):
                    if text := choice.get("delta", {}).get("content"):
                        yield text

        yield from self._request(model, "/v1/chat/completions", body, decode)

    def embed(self, texts):
        model = self._need("ai.embed_model", True)

        def decode(response):
            entries = sorted(json.load(response)["data"], key=lambda item: item["index"])
            yield from (item["embedding"] for item in entries)

        return list(self._request(model, "/v1/embeddings", {"model": model, "input": texts}, decode))

    def close(self):
        with self._lock:
            self._closed = True
            for process in self._processes.values():
                if process.poll() is None:
                    process.terminate()
            for process in self._processes.values():
                try:
                    process.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
            self._scratch.cleanup()
