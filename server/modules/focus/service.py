"""Rules of the Focus module. Durations are always computed from the recorded times."""
import math
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path

UNDO = timedelta(seconds=10)
PAGE = 30
KEPT = "kind = 'focus' AND state IN ('review', 'done')"
CHANGED = "This session changed in another window."


class Refused(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def iso(t: datetime) -> str:
    return t.isoformat(timespec="milliseconds")


def local_day(t: datetime) -> str:
    return t.astimezone().date().isoformat()


def seconds(start: str, end: str) -> float:
    return max(0.0, (datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds())


class Focus:
    def __init__(self, ctx):
        self.now = ctx.now
        self.store = ctx.open_store(Path(__file__).parent / "migrations")

    # --- reading

    def _view(self, db, row, now: str) -> dict:
        end = row["ended_at"] or now
        paused_since, paused = None, 0.0
        for p in db.execute("SELECT started_at, ended_at FROM pauses WHERE session_id = ?", (row["id"],)):
            if p["ended_at"]:
                paused += seconds(p["started_at"], p["ended_at"])
            else:
                paused_since = p["started_at"]
        wall = seconds(row["started_at"], paused_since or end)
        net = int(max(0.0, wall - paused))
        corrected = row["corrected_minutes"]
        category = db.execute("SELECT id, name, color FROM categories WHERE id = ?", (row["category_id"],)).fetchone()
        return {
            **{k: row[k] for k in ("id", "kind", "rest", "intention", "planned_s", "started_at", "ended_at", "day",
                                   "state", "note", "corrected_minutes")},
            "category": dict(category) if category else None,
            "paused_since": paused_since, "paused_s": paused, "net_s": net,
            "counted_s": net if corrected is None else corrected * 60,
            "max_minutes": math.ceil(seconds(row["started_at"], end) / 60),
            "early": net < row["planned_s"],
        }

    def _settings(self, db) -> dict:
        s = dict(db.execute("SELECT * FROM settings").fetchone())
        del s["id"]
        return {**s, "animation": bool(s["animation"])}

    def _next_break(self, db, day: str, every: int) -> dict:
        """Long when `every` sessions of the same day followed the last long break."""
        done = db.execute(
            f"SELECT count(*) FROM sessions WHERE {KEPT} AND day = ? AND id > "
            "(SELECT coalesce(max(id), 0) FROM sessions WHERE rest = 'long')", (day,)).fetchone()[0]
        return {"kind": "long" if done >= every else "short", "done": done, "every": every}

    def _state(self, db) -> dict:
        now = self.now()
        active = db.execute("SELECT * FROM sessions WHERE state IN ('running', 'review')").fetchone()
        last = db.execute("SELECT * FROM sessions ORDER BY id DESC LIMIT 1").fetchone()
        undo = None
        if last and last["state"] == "abandoned":
            until = datetime.fromisoformat(last["ended_at"]) + UNDO
            if now <= until:
                undo = {"id": last["id"], "until": iso(until)}
        used = db.execute(
            "SELECT c.id FROM sessions s LEFT JOIN categories c ON c.id = s.category_id AND c.archived = 0 "
            "WHERE s.kind = 'focus' ORDER BY s.id DESC LIMIT 1").fetchone()
        settings = self._settings(db)
        return {
            "session": self._view(db, active, iso(now)) if active else None,
            "undo": undo,
            "next_break": self._next_break(db, active["day"] if active else local_day(now), settings["long_every"]),
            "settings": settings,
            "categories": [self._category(r) for r in
                           db.execute("SELECT * FROM categories ORDER BY name COLLATE NOCASE")],
            "last_category_id": used["id"] if used else None,
        }

    def state(self) -> dict:
        with self.store.connect() as db:
            return self._state(db)

    # --- flow

    def _insert(self, db, kind: str, minutes: int, rest=None, intention="", category_id=None):
        now = self.now()
        try:
            db.execute(
                "INSERT INTO sessions(kind, rest, intention, category_id, planned_s, started_at, day, state) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, 'running')",
                (kind, rest, intention, category_id, minutes * 60, iso(now), local_day(now)))
        except sqlite3.IntegrityError as e:
            raise Refused(409, "A session is already running.") from e

    def start(self, intention: str, category_id: int | None, minutes: int | None) -> dict:
        with self.store.connect() as db:
            if category_id is not None and not db.execute(
                    "SELECT 1 FROM categories WHERE id = ? AND archived = 0", (category_id,)).fetchone():
                raise Refused(422, "This category no longer exists. Choose another one.")
            self._insert(db, "focus", minutes or self._settings(db)["focus_minutes"],
                         intention=intention, category_id=category_id)
            return self._state(db)

    @contextmanager
    def _change(self, id: int):
        with self.store.connect() as db:
            row = db.execute("SELECT * FROM sessions WHERE id = ?", (id,)).fetchone()
            if not row:
                raise Refused(404, "This session no longer exists.")
            yield db, row, iso(self.now())

    @staticmethod
    def _close_pause(db, id: int, now: str):
        db.execute("UPDATE pauses SET ended_at = ? WHERE session_id = ? AND ended_at IS NULL", (now, id))

    def pause(self, id: int) -> dict:
        with self._change(id) as (db, row, now):
            if row["state"] != "running" or row["kind"] != "focus":
                raise Refused(409, CHANGED)
            db.execute("INSERT INTO pauses(session_id, started_at) VALUES (?, ?) ON CONFLICT DO NOTHING", (id, now))
            return self._state(db)

    def resume(self, id: int) -> dict:
        with self._change(id) as (db, row, now):
            if row["state"] != "running":
                raise Refused(409, CHANGED)
            self._close_pause(db, id, now)
            return self._state(db)

    def end(self, id: int) -> dict:
        """Stopping twice keeps the first end time."""
        with self._change(id) as (db, row, now):
            if row["state"] == "abandoned":
                raise Refused(409, CHANGED)
            if row["state"] == "running":
                self._close_pause(db, id, now)
                db.execute("UPDATE sessions SET state = ?, ended_at = ? WHERE id = ?",
                           ("review" if row["kind"] == "focus" else "done", now, id))
            return self._state(db)

    def abandon(self, id: int) -> dict:
        """A pending pause stays open: undoing the drop gives the session back as it was."""
        with self._change(id) as (db, row, now):
            if row["state"] != "running" or row["kind"] != "focus":
                raise Refused(409, CHANGED)
            db.execute("UPDATE sessions SET state = 'abandoned', ended_at = ? WHERE id = ?", (now, id))
            return self._state(db)

    def undo(self, id: int) -> dict:
        with self._change(id) as (db, _, _now):
            undo = self._state(db)["undo"]
            if not undo or undo["id"] != id:
                raise Refused(409, "Too late to undo: the session was dropped.")
            db.execute("UPDATE sessions SET state = 'running', ended_at = NULL WHERE id = ?", (id,))
            return self._state(db)

    def _save(self, db, row, now: str, changes: dict):
        minutes = changes.get("corrected_minutes")
        top = self._view(db, row, now)["max_minutes"]
        if minutes is not None and minutes > top:
            raise Refused(422, f"The session lasted {top} min at most, pauses included.")
        for key, value in changes.items():
            db.execute(f"UPDATE sessions SET {key} = ? WHERE id = ?", (value, row["id"]))

    def finish(self, id: int, note: str, corrected_minutes: int | None, rest: str | None) -> dict:
        with self._change(id) as (db, row, now):
            if row["state"] != "review":
                raise Refused(409, CHANGED)
            self._save(db, row, now, {"note": note, "corrected_minutes": corrected_minutes, "state": "done"})
            if rest:
                self._insert(db, "break", self._settings(db)[f"{rest}_minutes"], rest=rest)
            return self._state(db)

    # --- settings and categories

    def set_settings(self, values: dict) -> dict:
        with self.store.connect() as db:
            db.execute("UPDATE settings SET focus_minutes = :focus_minutes, short_minutes = :short_minutes, "
                       "long_minutes = :long_minutes, long_every = :long_every, scene = :scene, "
                       "animation = :animation", values)
            return self._state(db)

    @staticmethod
    def _category(row) -> dict:
        return {**dict(row), "archived": bool(row["archived"])}

    def add_category(self, values: dict) -> dict:
        with self._category_names(), self.store.connect() as db:
            return self._category(db.execute(
                "INSERT INTO categories(name, color, subject_id) VALUES (:name, :color, :subject_id) RETURNING *",
                values).fetchone())

    def edit_category(self, id: int, changes: dict) -> dict:
        """`changes` only holds columns validated by the route."""
        with self._category_names(), self.store.connect() as db:
            for key, value in changes.items():
                db.execute(f"UPDATE categories SET {key} = ? WHERE id = ?", (value, id))
            row = db.execute("SELECT * FROM categories WHERE id = ?", (id,)).fetchone()
            if not row:
                raise Refused(404, "Category not found.")
            return self._category(row)

    @staticmethod
    @contextmanager
    def _category_names():
        try:
            yield
        except sqlite3.IntegrityError as e:
            raise Refused(409, "A category already has this name.") from e

    # --- history and statistics

    def _kept(self, db, id: int):
        row = db.execute("SELECT * FROM sessions WHERE id = ? AND kind = 'focus' AND state != 'abandoned'",
                         (id,)).fetchone()
        if not row:
            raise Refused(404, "This session no longer exists.")
        if row["state"] == "running":
            raise Refused(409, "This session is still running.")
        return row

    def session(self, id: int) -> dict:
        with self.store.connect() as db:
            return self._view(db, self._kept(db, id), iso(self.now()))

    def history(self, before: int | None) -> dict:
        with self.store.connect() as db:
            rows = db.execute(f"SELECT * FROM sessions WHERE {KEPT} AND (? IS NULL OR id < ?) ORDER BY id DESC LIMIT ?",
                              (before, before, PAGE + 1)).fetchall()
            now = iso(self.now())
            return {"sessions": [self._view(db, r, now) for r in rows[:PAGE]], "more": len(rows) > PAGE}

    def edit_session(self, id: int, changes: dict) -> dict:
        with self.store.connect() as db:
            now = iso(self.now())
            self._save(db, self._kept(db, id), now, changes)
            return self._view(db, self._kept(db, id), now)

    def delete_session(self, id: int):
        with self.store.connect() as db:
            self._kept(db, id)
            db.execute("DELETE FROM sessions WHERE id = ?", (id,))

    def stats(self) -> dict:
        now = self.now()
        today = now.astimezone().date()
        week = {(today - timedelta(days=n)).isoformat(): {"seconds": 0, "sessions": 0} for n in range(6, -1, -1)}
        categories: dict[int | None, dict] = {}
        with self.store.connect() as db:
            for row in db.execute(f"SELECT * FROM sessions WHERE {KEPT} AND day BETWEEN ? AND ?",
                                  (min(week), max(week))).fetchall():
                s = self._view(db, row, iso(now))
                c = s["category"] or {"id": None, "name": None, "color": None}
                for total in (week[s["day"]], categories.setdefault(c["id"], {**c, "seconds": 0, "sessions": 0})):
                    total["seconds"] += s["counted_s"]
                    total["sessions"] += 1
        return {"today": week[today.isoformat()], "week": [{"day": d, **v} for d, v in week.items()],
                "categories": sorted(categories.values(), key=lambda c: -c["seconds"])}

    def recents(self) -> list[dict]:
        with self.store.connect() as db:
            return [{"title": r["intention"], "href": f"/focus/stats/{r['id']}", "at": r["started_at"]}
                    for r in db.execute(f"SELECT id, intention, started_at FROM sessions WHERE {KEPT} "
                                        "AND intention != '' ORDER BY id DESC LIMIT 5")]
