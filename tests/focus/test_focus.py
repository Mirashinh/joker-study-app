"""Focus module, tested through its API with a simulated clock and Amsterdam time."""
import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from server.app import create_app

HOST = "http://127.0.0.1:5055"


@pytest.fixture(autouse=True)
def amsterdam(monkeypatch):
    monkeypatch.setenv("TZ", "Europe/Amsterdam")
    time.tzset()
    yield
    monkeypatch.undo()
    time.tzset()


class Focus:
    """Call shortcuts; each action returns the new state."""

    def __init__(self, cfg, clock):
        self.http = TestClient(create_app(cfg, clock, only={"focus"}), base_url=HOST)

    def call(self, method, path, body=None, status=200):
        r = self.http.request(method, f"/api/focus{path}", json=body)
        assert r.status_code == status, r.text
        return r.json() if r.content else None

    def state(self):
        return self.call("GET", "/state")

    def start(self, status=201, **body):
        return self.call("POST", "/start", body, status)

    def act(self, action, status=200, id=None, **body):
        id = id or self.state()["session"]["id"]
        return self.call("POST", f"/sessions/{id}/{action}", body, status)

    def finish(self, status=200, id=None, **body):
        return self.act("finish", status, id, **body)

    def stats(self):
        return self.call("GET", "/stats")

    def history(self, query=""):
        return self.call("GET", f"/sessions{query}")

    def run(self, clock, minutes, **body):
        """A whole session, without a break afterwards."""
        id = self.start(**body)["session"]["id"]
        clock.advance(minutes=minutes)
        self.act("end")
        self.finish()
        return id


@pytest.fixture
def focus(cfg, clock):
    return Focus(cfg, clock)


def at(*parts):
    return datetime(*parts, tzinfo=timezone.utc)


# --- flow

def test_nothing_runs_until_asked_and_defaults_are_50_10_20_every_4(focus):
    s = focus.state()
    assert s["session"] is None and s["undo"] is None
    assert s["settings"] == {"focus_minutes": 50, "short_minutes": 10, "long_minutes": 20,
                             "long_every": 4, "scene": "clip", "animation": True}


def test_full_cycle(focus, clock):
    s = focus.start(intention="  Chapitre 3 ")["session"]
    assert (s["kind"], s["state"], s["intention"], s["planned_s"]) == ("focus", "running", "Chapitre 3", 3000)
    clock.advance(minutes=54)
    s = focus.act("end")
    assert s["session"]["state"] == "review" and s["session"]["net_s"] == 54 * 60
    assert s["next_break"] == {"kind": "short", "done": 1, "every": 4}
    clock.advance(minutes=1)
    s = focus.finish(note="Fini", rest="short")["session"]
    assert (s["kind"], s["rest"], s["planned_s"], s["net_s"]) == ("break", "short", 600, 0)
    clock.advance(minutes=12)
    assert focus.act("end")["session"] is None
    [h] = focus.history()["sessions"]
    assert (h["note"], h["counted_s"], h["early"]) == ("Fini", 54 * 60, False)


def test_suspensions_do_not_count(focus, clock):
    focus.start(minutes=30)
    clock.advance(minutes=10)
    assert focus.act("pause")["session"]["paused_since"]
    clock.advance(minutes=5)
    s = focus.act("resume")["session"]
    assert s["paused_since"] is None and s["paused_s"] == 300 and s["net_s"] == 600
    clock.advance(minutes=7)
    focus.act("pause")
    clock.advance(minutes=60)
    s = focus.act("end")["session"]  # stop while paused
    assert s["net_s"] == 17 * 60


def test_double_suspend_and_double_resume_change_nothing(focus, clock):
    focus.start()
    clock.advance(minutes=1)
    first = focus.act("pause")["session"]["paused_since"]
    clock.advance(minutes=1)
    assert focus.act("pause")["session"]["paused_since"] == first
    focus.act("resume")
    clock.advance(minutes=1)
    assert focus.act("resume")["session"]["net_s"] == 120


def test_second_end_keeps_the_first_time(focus, clock):
    id = focus.start()["session"]["id"]
    clock.advance(minutes=50)
    end = focus.act("end")["session"]["ended_at"]
    clock.advance(minutes=5)
    assert focus.act("end", id=id)["session"]["ended_at"] == end


def test_early_end_is_kept_and_marked(focus, clock):
    focus.run(clock, 20)
    [h] = focus.history()["sessions"]
    assert h["early"] and h["counted_s"] == 1200
    assert focus.stats()["today"] == {"seconds": 1200, "sessions": 1}


def test_a_break_can_be_skipped_but_not_suspended(focus, clock):
    focus.start()
    clock.advance(minutes=50)
    focus.act("end")
    assert focus.finish()["session"] is None
    focus.start()
    focus.act("end")
    focus.finish(rest="short")
    focus.act("pause", 409)


# --- one session only

def test_double_start_gives_one_session(focus):
    focus.start()
    assert "already" in focus.start(status=409)["detail"]


def test_simultaneous_starts_give_one_session(focus):
    with ThreadPoolExecutor(8) as pool:
        codes = list(pool.map(lambda _: focus.http.post("/api/focus/start", json={}).status_code, range(8)))
    assert sorted(codes) == [201] + [409] * 7


def test_the_database_itself_refuses_two_active_sessions(focus, cfg):
    focus.start()
    db = sqlite3.connect(cfg.data_dir / "modules" / "focus" / "focus.db")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO sessions(kind, planned_s, started_at, day, state) VALUES ('focus', 60, 'x', 'x', 'review')")
    db.close()


def test_an_unwritten_note_blocks_a_new_start(focus):
    focus.start()
    focus.act("end")
    focus.start(status=409)


def test_finishing_twice_starts_one_break(focus):
    id = focus.start()["session"]["id"]
    focus.act("end")
    focus.finish(rest="short")
    focus.finish(409, id=id, rest="short", note="écrase")
    assert focus.history()["sessions"][0]["note"] == ""


def test_running_session_survives_a_restart(focus, cfg, clock):
    focus.start(intention="Tenir", minutes=30)
    clock.advance(minutes=10)
    focus.act("pause")
    clock.advance(hours=3)
    s = Focus(cfg, clock).state()["session"]
    assert (s["intention"], s["net_s"], s["paused_since"] is None) == ("Tenir", 600, False)


# --- abandon

def test_abandon_is_undone_within_10_seconds(focus, clock):
    id = focus.start(intention="Oups")["session"]["id"]
    clock.advance(minutes=5)
    s = focus.act("abandon")
    assert s["session"] is None and s["undo"]["id"] == id
    clock.advance(seconds=10)
    s = focus.act("undo", id=id)
    assert s["session"]["state"] == "running" and s["session"]["net_s"] == 310 and s["undo"] is None


def test_undo_expires(focus, clock):
    id = focus.start()["session"]["id"]
    focus.act("abandon")
    clock.advance(seconds=10, milliseconds=1)
    assert focus.state()["undo"] is None
    focus.act("undo", 409, id=id)


def test_undo_restores_a_suspended_session(focus, clock):
    id = focus.start()["session"]["id"]
    clock.advance(minutes=5)
    focus.act("pause")
    clock.advance(minutes=1)
    focus.act("abandon")
    clock.advance(seconds=5)
    s = focus.act("undo", id=id)["session"]
    assert s["paused_since"] and s["net_s"] == 300


def test_undo_is_refused_once_another_session_started(focus, clock):
    id = focus.start()["session"]["id"]
    focus.act("abandon")
    focus.start()
    assert focus.state()["undo"] is None
    focus.act("undo", 409, id=id)


def test_abandoned_sessions_count_nowhere(focus, clock):
    focus.start(intention="Rien")
    clock.advance(minutes=30)
    focus.act("abandon")
    assert focus.stats()["today"] == {"seconds": 0, "sessions": 0}
    assert focus.history()["sessions"] == [] and focus.call("GET", "/recents") == []
    focus.start()
    assert focus.act("end")["next_break"]["done"] == 1


# --- correction

def test_correction_bounds(focus, clock):
    focus.start()
    clock.advance(minutes=100, seconds=20)
    focus.act("pause")
    clock.advance(minutes=20)
    focus.act("end")
    focus.finish(422, corrected_minutes=-1)
    assert "121" in focus.finish(422, corrected_minutes=122)["detail"]
    assert focus.state()["session"]["state"] == "review"  # nothing changed
    focus.finish(corrected_minutes=50)
    [h] = focus.history()["sessions"]
    assert (h["counted_s"], h["net_s"], h["max_minutes"]) == (3000, 6020, 121)
    path = f"/sessions/{h['id']}"
    assert focus.call("PATCH", path, {"corrected_minutes": 0})["counted_s"] == 0
    focus.call("PATCH", path, {"corrected_minutes": 122}, 422)
    assert focus.call("PATCH", path, {"note": "x"})["counted_s"] == 0  # the note alone does not touch the minutes
    assert focus.call("PATCH", path, {"corrected_minutes": None})["counted_s"] == 6020


# --- pause longue

def take(focus, clock, rest):
    focus.start()
    clock.advance(minutes=50)
    proposed = focus.act("end")["next_break"]
    focus.finish(rest=rest)
    if rest:
        clock.advance(minutes=10)
        focus.act("end")
    return proposed["kind"]


def test_long_break_every_four_sessions(focus, clock):
    clock.value = at(2026, 12, 26, 5, 0)
    assert [take(focus, clock, "short") for _ in range(3)] == ["short"] * 3
    assert take(focus, clock, "long") == "long"
    assert [take(focus, clock, "short") for _ in range(3)] == ["short"] * 3
    assert take(focus, clock, None) == "long"
    assert take(focus, clock, "long") == "long"  # a skipped long break is still due
    assert take(focus, clock, "short") == "short"


def test_long_break_follows_the_setting_and_restarts_each_day(focus, clock):
    settings = focus.state()["settings"]
    focus.call("PUT", "/settings", {**settings, "long_every": 2, "long_minutes": 30})
    assert take(focus, clock, None) == "short"
    clock.advance(days=1)
    assert take(focus, clock, "short") == "short"
    focus.start()
    focus.act("end")
    assert focus.finish(rest="long")["session"]["planned_s"] == 1800


# --- settings and categories

@pytest.mark.parametrize("change", [
    {"focus_minutes": 0}, {"focus_minutes": 241}, {"short_minutes": 0}, {"short_minutes": 61},
    {"long_minutes": 121}, {"long_every": 1}, {"long_every": 13}, {"focus_minutes": "abc"}, {"scene": "plage"}, {"scene": "youtube"}, {"scene": "movie"}])
def test_settings_out_of_range_are_refused(focus, change):
    settings = focus.state()["settings"]
    focus.call("PUT", "/settings", {**settings, **change}, 422)
    assert focus.state()["settings"] == settings


def test_retired_scene_upgrades_to_videos_without_changing_other_settings(cfg, clock):
    migrations = Path(__file__).resolve().parents[2] / "server" / "modules" / "focus" / "migrations"
    path = cfg.data_dir / "modules" / "focus" / "focus.db"
    path.parent.mkdir(parents=True)
    with sqlite3.connect(path) as db:
        for previous in sorted(migrations.glob("00[12]_*.sql")):
            db.executescript(previous.read_text())
        db.execute("UPDATE settings SET scene = 'dessin', focus_minutes = 25, animation = 0")
        db.execute("PRAGMA user_version = 2")

    focus = Focus(cfg, clock)
    settings = focus.state()["settings"]
    assert (settings["scene"], settings["focus_minutes"], settings["animation"]) == ("clip", 25, False)
    focus.call("PUT", "/settings", {**settings, "scene": "dessin"}, 422)


def test_settings_apply_to_the_next_session_only(focus):
    focus.start()
    settings = {**focus.state()["settings"], "focus_minutes": 25, "scene": "clip", "animation": False}
    s = focus.call("PUT", "/settings", settings)
    assert s["settings"] == settings and s["session"]["planned_s"] == 3000
    focus.act("abandon")
    assert focus.start()["session"]["planned_s"] == 1500


@pytest.mark.parametrize("body", [{"minutes": 0}, {"minutes": 241}, {"intention": "x" * 201}])
def test_bad_start_is_refused(focus, body):
    focus.start(422, **body)
    assert focus.state()["session"] is None


def test_categories(focus, clock):
    maths = focus.call("POST", "/categories", {"name": " Maths ", "color": "#e60012", "subject_id": 7}, 201)
    assert maths == {"id": maths["id"], "name": "Maths", "color": "#e60012", "subject_id": 7, "archived": False}
    focus.call("POST", "/categories", {"name": "maths", "color": "#000000"}, 409)
    focus.call("POST", "/categories", {"name": "Bio", "color": "red"}, 422)
    focus.call("POST", "/categories", {"name": "  ", "color": "#000000"}, 422)
    path = f"/categories/{maths['id']}"
    assert focus.call("PATCH", path, {"subject_id": None})["subject_id"] is None
    assert focus.state()["last_category_id"] is None
    focus.run(clock, 10, category_id=maths["id"])
    assert focus.state()["last_category_id"] == maths["id"]
    focus.call("PATCH", path, {"archived": True})
    s = focus.state()
    assert s["last_category_id"] is None and s["categories"][0]["archived"]
    focus.start(422, category_id=maths["id"])
    assert focus.history()["sessions"][0]["category"]["name"] == "Maths"  # the history keeps its name
    focus.call("POST", "/categories", {"name": "Maths", "color": "#000000"}, 201)
    focus.call("PATCH", path, {"archived": False}, 409)
    focus.call("PATCH", "/categories/99", {"name": "x"}, 404)
    focus.start(422, category_id=99)


# --- days and clock changes

def test_session_across_midnight_belongs_to_the_day_it_started(focus, clock):
    clock.value = at(2026, 12, 25, 22, 40)  # 23:40 in Amsterdam
    focus.run(clock, 50)
    s = focus.stats()
    assert s["today"] == {"seconds": 0, "sessions": 0}
    assert [(d["day"], d["seconds"]) for d in s["week"][-2:]] == [("2026-12-25", 3000), ("2026-12-26", 0)]


def test_the_local_day_is_used_not_the_utc_day(focus, clock):
    clock.value = at(2026, 12, 25, 23, 10)  # 00:10 on the 26th in Amsterdam
    focus.run(clock, 10)
    assert focus.stats()["week"][-1] == {"day": "2026-12-26", "seconds": 600, "sessions": 1}


@pytest.mark.parametrize("start, day", [
    (at(2026, 3, 29, 0, 30), "2026-03-29"),     # 01:30, puis 02:00 devient 03:00
    (at(2026, 10, 25, 0, 30), "2026-10-25")])   # 02:30, puis 03:00 redevient 02:00
def test_clock_change_does_not_alter_the_duration(focus, clock, start, day):
    clock.value = start
    focus.run(clock, 60)
    assert focus.history()["sessions"][0]["counted_s"] == 3600
    assert focus.stats()["week"][-1] == {"day": day, "seconds": 3600, "sessions": 1}


def test_day_limits_around_the_clock_change(focus, clock):
    clock.value = at(2026, 3, 29, 21, 59)  # 23:59 in summer time
    focus.run(clock, 1)
    clock.value = at(2026, 3, 29, 22, 1)   # 00:01 the next day
    focus.run(clock, 1)
    s = focus.stats()
    assert [d["day"] for d in s["week"]] == [f"2026-03-{n}" for n in range(24, 31)]
    assert [d["sessions"] for d in s["week"][-2:]] == [1, 1]


# --- statistics and history

def test_stats_equal_a_hand_computed_set_of_30_sessions(focus, clock):
    """5 sessions a day for 6 days, 21st to 26th; older than 7 days excluded separately."""
    ids = [focus.call("POST", "/categories", {"name": n, "color": "#112233"}, 201)["id"] for n in ("A", "B")]
    clock.value = at(2026, 12, 19, 8, 0)
    focus.run(clock, 45, category_id=ids[0])  # 8th day: outside the 7 days
    for day in range(21, 27):
        clock.value = at(2026, 12, day, 8, 0)
        for minutes, category in ((50, ids[0]), (50, ids[0]), (25, ids[1]), (10, None)):
            focus.run(clock, minutes, category_id=category)
        focus.start(category_id=ids[1])       # 5th: 30 min of which 10 paused, corrected to 15 on the last day
        clock.advance(minutes=20)
        focus.act("pause")
        clock.advance(minutes=10)
        focus.act("end")
        focus.finish(corrected_minutes=15 if day == 26 else None, rest="short")
        clock.advance(minutes=10)
        focus.act("end")
        focus.start()
        clock.advance(minutes=3)
        focus.act("abandon")
    s = focus.stats()
    # by hand: 50+50+25+10+20 = 155 min a day, 150 on the 26th
    assert [d["seconds"] // 60 for d in s["week"]] == [0, 155, 155, 155, 155, 155, 150]
    assert [d["sessions"] for d in s["week"]] == [0, 5, 5, 5, 5, 5, 5]
    assert s["today"] == {"seconds": 9000, "sessions": 5}
    # A: 6 x 100 = 600; B: 6 x 25 + 5 x 20 + 15 = 265; none: 6 x 10 = 60
    assert [(c["name"], c["seconds"] // 60, c["sessions"]) for c in s["categories"]] == [
        ("A", 600, 12), ("B", 265, 12), (None, 60, 6)]


def test_history_is_paged_editable_and_deletable(focus, clock):
    ids = []
    for _ in range(35):
        ids.append(focus.run(clock, 1))
    page = focus.history()
    assert [s["id"] for s in page["sessions"]] == ids[:4:-1] and page["more"]
    page = focus.history(f"?before={ids[5]}")
    assert [s["id"] for s in page["sessions"]] == ids[4::-1] and not page["more"]
    assert focus.call("PATCH", f"/sessions/{ids[0]}", {"note": "Revu"})["note"] == "Revu"
    assert focus.call("GET", f"/sessions/{ids[0]}")["note"] == "Revu"
    focus.call("DELETE", f"/sessions/{ids[0]}", status=204)
    focus.call("GET", f"/sessions/{ids[0]}", status=404)
    assert focus.stats()["today"]["sessions"] == 34


def test_a_running_session_cannot_be_deleted_or_edited(focus):
    id = focus.start()["session"]["id"]
    focus.call("DELETE", f"/sessions/{id}", status=409)
    focus.call("PATCH", f"/sessions/{id}", {"note": "x"}, 409)


def test_recents_are_the_last_5_with_an_intention(focus, clock):
    for i in range(7):
        focus.run(clock, 1, intention=f"But {i}")
    focus.run(clock, 1)
    r = focus.call("GET", "/recents")
    assert [x["title"] for x in r] == [f"But {i}" for i in (6, 5, 4, 3, 2)]
    assert r[0]["href"].startswith("/focus/stats/")


def test_a_restore_brings_back_the_saved_sessions(focus, clock):
    focus.run(clock, 10, intention="Avant")
    name = focus.http.post("/api/backups").json()["name"]
    focus.start(intention="Après")
    assert focus.http.post("/api/backups/restore", json={"name": name, "source": "local"}).status_code == 200
    assert focus.state()["session"] is None
    assert [s["intention"] for s in focus.history()["sessions"]] == ["Avant"]
