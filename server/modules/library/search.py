"""Passage search: by words, by meaning, then both lists merged."""
import math
from dataclasses import dataclass

import numpy as np

from ...ai import AIUnavailable
from . import text
from .library import SUBFOLDERS, Library
from .worker import Reader, unit

POOL = 40           # candidates kept in each list
RRF = 60
SAME = 0.85         # share of common words from which two passages are the same
MEANT = 0.5         # closeness of meaning from which a passage counts as found
MEANT_ACROSS = 0.35 # the same across two languages, where closeness is always lower


@dataclass(frozen=True)
class Scope:
    document: int | None = None
    folder: int | None = None

    def sql(self) -> tuple[str, list]:
        """Condition on passages.document_id."""
        if self.document is not None:
            return "p.document_id = ?", [self.document]
        if self.folder is not None:
            return f"p.document_id IN ({SUBFOLDERS} SELECT id FROM documents WHERE folder_id IN (SELECT id FROM inside))", [self.folder]
        return "1", []


@dataclass
class Found:
    passages: list[dict]
    coverage: float      # share of the useful words in the best passage, rare words weighing more
    closeness: float     # best closeness of meaning, 0 without a model


class Search:
    def __init__(self, lib: Library, reader: Reader):
        self.lib, self.store, self.reader = lib, lib.store, reader

    def run(self, queries: list[str], scope: Scope = Scope(), limit: int = 8, words: bool = True) -> Found:
        """Best passages. `queries`: the same request in several forms, for example translated.

        Without `words`, meaning decides alone: words from another language only bring noise."""
        where, args = scope.sql()
        vector, model = self._vector(queries[0])
        rank: dict[int, float] = {}
        closeness, forms = 0.0, [w for w in map(text.terms, queries) if w] if words else []
        with self.store.connect() as db:
            asks = [e for form in forms for e in (text.match(form), text.pairs(form)) if e]
            if forms and text.asks_meaning(" ".join(queries)):
                asks += [f'({text.match(form)}) AND "definition"*' for form in forms]
            for ask in asks:
                rows = db.execute(f"SELECT p.id FROM words JOIN passages p ON p.id = words.rowid WHERE words MATCH ? AND {where} "
                                  "ORDER BY bm25(words, 2.0, 1.0), p.id LIMIT ?", (ask, *args, POOL))
                for i, r in enumerate(rows):
                    rank[r["id"]] = rank.get(r["id"], 0) + 1 / (RRF + i + 1)
            if vector is not None:
                rows = db.execute(f"SELECT v.passage_id, v.data FROM vectors v JOIN passages p ON p.id = v.passage_id "
                                  f"WHERE v.model = ? AND {where}", (model, *args)).fetchall()
                near = self._nearest(vector, rows)
                closeness = near[0][1] if near else 0.0
                for i, (id, _) in enumerate(near):
                    rank[id] = rank.get(id, 0) + 1 / (RRF + i + 1)
            passages, seen = [], []
            for id in sorted(rank, key=lambda id: (-rank[id], id)):
                passage = self._passage(db, id, rank[id])
                body = set(text.plain(passage["text"]).split())
                if any(len(body & s) >= SAME * len(body | s) for s in seen):
                    continue  # same page in two documents, for example a course and its annotated version
                seen.append(body)
                passages.append(passage)
                if len(passages) == limit:
                    break
            coverage = max((self._coverage(db, form, passages) for form in forms), default=0.0)
        return Found(passages, coverage, closeness)

    def complete(self, scope: Scope) -> bool:
        """True if every passage already has its vector: otherwise meaning alone would miss pages."""
        where, args = scope.sql()
        with self.store.connect() as db:
            return bool(self.reader.model) and not db.execute(
                "SELECT 1 FROM passages p LEFT JOIN vectors v ON v.passage_id = p.id AND v.model = ? "
                f"WHERE v.passage_id IS NULL AND {where} LIMIT 1", (self.reader.model, *args)).fetchone()

    def _vector(self, query: str):
        """Vector of the question, or nothing: word search is then enough."""
        model = self.reader.model
        if not model:
            return None, None
        try:
            return unit(self.reader.ai.embed([query[:2000]])[0]), model
        except AIUnavailable:
            return None, None

    @staticmethod
    def _nearest(vector: np.ndarray, rows) -> list[tuple[int, float]]:
        rows = [r for r in rows if len(r["data"]) == vector.nbytes]
        if not rows:
            return []
        scores = np.frombuffer(b"".join(r["data"] for r in rows), np.float32).reshape(len(rows), -1) @ vector
        return [(rows[i]["passage_id"], float(scores[i])) for i in np.argsort(-scores)[:POOL]]

    @staticmethod
    def _passage(db, passage_id: int, score: float) -> dict:
        r = db.execute("SELECT p.*, d.title, substr(g.text, p.start + 1, p.stop - p.start) AS text FROM passages p "
                       "JOIN documents d ON d.id = p.document_id JOIN pages g ON g.document_id = p.document_id AND g.number = p.page "
                       "WHERE p.id = ?", (passage_id,)).fetchone()
        return dict(r) | {"score": score, "href": f"/library/doc/{r['document_id']}/p/{r['page']}/s/{r['start']}-{r['stop']}"}

    @staticmethod
    def _coverage(db, words: list[str], passages: list[dict]) -> float:
        total = db.execute("SELECT count(*) FROM passages").fetchone()[0]
        weight = {w: math.log(1 + total / (1 + db.execute(
            "SELECT count(*) FROM words WHERE words MATCH ?", (text.match([w]),)).fetchone()[0])) for w in words}
        best = 0.0
        for p in passages:
            body = text.plain(f"{p['section']} {p['text']}")
            best = max(best, sum(v for w, v in weight.items() if text.has(w, body)))
        return best / (sum(weight.values()) or 1)
