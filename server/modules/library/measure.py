"""Measure the installed models on real PDFs. Run by hand, outside the app:

    .venv/bin/python -m server.modules.library.measure <pdf folder> <questions.json> <results folder>
        [--models qwen2:7b,qwen3.5:4b]

questions.json : [{"id", "kind": "factual" | "synthesis" | "none", "question", "expected": [{"file", "page"}]}]
where "file" is the start of the PDF name. The app's real data is never opened. The script picks no
model: it writes report.json, answers-to-grade.md (shuffled, without model names) and key.json (open it afterwards)."""
import argparse
import json
import random
import re
import statistics
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from ...ai import AI, OLLAMA, is_embedder
from ...backup import Backups
from ...config import Config
from ...context import Context
from ...db import Store
from .chat import Chat, Citations
from .library import Library
from .search import Scope, Search
from .worker import Reader

SAVED = ("first_token_s", "tokens_per_s")


class MeasuredAI(AI):
    """Same request as the app, with a forced model and the counters Ollama gives at the end."""
    model = ""

    def _need(self, key: str, embed: bool) -> str:
        return super()._need(key, embed) if embed else self.model

    def _call(self, path, body=None, timeout=300):
        reply = super()._call(path, body, timeout)
        return _Tap(reply, self) if path == "/api/chat" else reply

    def chat(self, *a, **kw):
        self.started, self.first, self.raw, self.stats = time.perf_counter(), None, "", {}
        for piece in super().chat(*a, **kw):
            self.first = self.first or time.perf_counter()
            self.raw += piece
            yield piece


class _Tap:
    """Let Ollama's answer through and keep the last line, which holds the durations."""

    def __init__(self, reply, ai):
        self.reply, self.ai = reply, ai

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.reply.close()

    def __iter__(self):
        for line in self.reply:
            if b'"done":true' in line.replace(b" ", b""):
                self.ai.stats = json.loads(line)
            yield line


def prepare(pdfs: Path, out: Path, url: str) -> tuple[Library, Reader, Chat, MeasuredAI]:
    cfg = Config(out / "data", out / "backups", lambda: None)
    now = lambda: datetime.now(timezone.utc)  # noqa: E731
    store = Store(cfg)
    ai = MeasuredAI(store, url)
    lib = Library(Context("library", cfg, now, threading.RLock(), ai, Backups(cfg, store, now), {}))
    reader = Reader(lib)
    for path in sorted(pdfs.rglob("*.pdf")):
        try:
            with path.open("rb") as f:
                lib.add(f, path.name, None)
        except Exception as e:
            print(f"  skipped: {path.name} ({getattr(e, 'detail', e)})")
    while reader.read_next():
        pass
    while ai.status()["embed_model"] and reader.embed_next():
        pass
    return lib, reader, Chat(lib, Search(lib, reader)), ai


def cited(raw: str) -> list[int]:
    """Every number written by the model, real or invented."""
    marks = Citations(set(range(1000)))
    marks.feed(raw)
    marks.finish()
    return marks.used


def ask(chat: Chat, ai: MeasuredAI, q: dict) -> dict:
    thread = chat.add(Scope())
    given: list[dict] = []
    find = Chat.passages.__get__(chat)

    def spy(*a):
        given[:] = find(*a)
        return given
    chat.passages = spy
    ai.raw, ai.stats, ai.first = "", {}, None
    t0, first, message, error = time.perf_counter(), None, None, None
    for event in chat.ask(thread["id"], q["question"]):
        if event["type"] == "text" and first is None:
            first = time.perf_counter() - t0
        message = event.get("message", message) if event["type"] == "done" else message
        error = event["text"] if event["type"] == "error" else error
    expected = {(e["file"], e["page"]) for e in q.get("expected", [])}

    def right(p):
        return any(p["title"].startswith(f) and p["page"] == n for f, n in expected)
    numbers = cited(ai.raw) if message and given else []
    took = ai.stats.get("eval_duration", 0) / 1e9
    return {"id": q["id"], "kind": q["kind"], "question": q["question"], "answer": message["text"] if message else f"Erreur : {error}",
            "missing": bool(message) and message["kind"] == "missing", "by_model": bool(given),
            "found": [f"{p['title']}, p. {p['page']}" for p in given], "hit": any(map(right, given)) if expected else None,
            "cites_right_page": any(right(s) for s in message["sources"].values()) if expected and message else None,
            "sources": [f"{s['title']}, p. {s['page']}" for s in message["sources"].values()] if message else [],
            "cited": len(numbers), "valid": sum(1 <= n <= len(given) for n in numbers),
            "first_token_s": first, "total_s": time.perf_counter() - t0,
            "tokens_per_s": ai.stats["eval_count"] / took if took else None}


def rate(values) -> float | None:
    values = [bool(v) for v in values if v is not None]
    return round(sum(values) / len(values), 3) if values else None


def summary(rows: list[dict], memory: int | None, load: float) -> dict:
    facts, none = [r for r in rows if r["kind"] == "factual"], [r for r in rows if r["kind"] == "none"]
    real = [r for r in rows if r["kind"] != "none"]
    total = sum(r["cited"] for r in rows)
    speed = {k: [r[k] for r in rows if r[k] is not None and r["by_model"]] for k in SAVED}
    return {"questions": len(rows), **{k: round(statistics.median(v), 2) if v else None for k, v in speed.items()},
            "first_token_max_s": round(max(speed["first_token_s"], default=0), 2), "load_s": round(load, 2),
            "memory_gb": round(memory / 1e9, 2) if memory else None,
            "hit_at_8": rate(r["hit"] for r in facts), "cites_right_page": rate(r["cites_right_page"] for r in facts),
            "valid_citations": round(sum(r["valid"] for r in rows) / total, 3) if total else None,
            "answers_with_source": rate(bool(r["sources"]) for r in real if not r["missing"]),
            "correct_refusals": rate(r["missing"] for r in none), "wrong_refusals": rate(r["missing"] for r in real)}


def blind(results: dict[str, list[dict]], out: Path):
    order, key = random.Random(), {}
    page = ["# Answers to grade", "", "Grade each answer without opening key.json: right, partly right, or wrong.", ""]
    for rows in zip(*results.values()):
        named = list(zip(results, rows))
        order.shuffle(named)
        q = rows[0]
        page += [f"## Question {q['id']} ({q['kind']})", "", q["question"], ""]
        key[str(q["id"])] = {}
        for letter, (model, r) in zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ", named):
            key[str(q["id"])][letter] = model
            page += [f"### Answer {letter}", "", re.sub(r"^#", r"\\#", r["answer"], flags=re.M), "",
                     f"Sources: {'; '.join(r['sources']) or 'none'}", "", "Grade: ", ""]
    (out / "answers-to-grade.md").write_text("\n".join(page))
    (out / "key.json").write_text(json.dumps(key, ensure_ascii=False, indent=1))


def run(pdfs: Path, questions: Path, out: Path, models: list[str] | None = None, ollama_url: str = OLLAMA) -> dict:
    if (out / "data").exists():
        raise SystemExit(f"{out} already holds a measurement. Choose another folder.")
    out.mkdir(parents=True, exist_ok=True)
    asked = json.loads(questions.read_text())
    print("Reading the PDFs…")
    _, _, chat, ai = prepare(pdfs, out, ollama_url)
    names = models or [m for m in ai.models() if not is_embedder(m)]
    report, results = {}, {}
    for model in names:
        print(f"{model} : {len(asked)} questions")
        ai.model = model
        t0 = time.perf_counter()
        "".join(ai.chat([{"role": "user", "content": "Hello"}]))  # loading into memory, counted separately
        load = time.perf_counter() - t0
        results[model] = [ask(chat, ai, q) for q in asked]
        try:
            with ai._call("/api/ps") as r:
                memory = next((m["size"] for m in json.load(r).get("models", []) if m.get("name") == model), None)
        except (ValueError, KeyError):
            memory = None
        report[model] = summary(results[model], memory, load)
    (out / "report.json").write_text(json.dumps({"summary": report, "details": results}, ensure_ascii=False, indent=1))
    blind(results, out)
    return report


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("pdfs", type=Path)
    p.add_argument("questions", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--models", type=lambda s: s.split(","))
    a = p.parse_args()
    print(json.dumps(run(a.pdfs, a.questions, a.out, a.models), ensure_ascii=False, indent=1))
    print(f"To grade: {a.out / 'answers-to-grade.md'}")


if __name__ == "__main__":
    main()
