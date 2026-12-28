import pytest
from fastapi.testclient import TestClient

from server.app import create_app

HOST = "http://127.0.0.1:5055"


@pytest.fixture
def client(cfg, clock):
    with TestClient(create_app(cfg, clock), base_url=HOST) as c:
        yield c


def test_health_identifies_the_app(client):
    assert client.get("/api/health").json()["app"] == "joker-study"


def test_subject_is_created_renamed_archived(client):
    s = client.post("/api/subjects", json={"name": "  Biologie "}).json()
    assert s["name"] == "Biologie"
    client.patch(f"/api/subjects/{s['id']}", json={"name": "Bio"})
    assert [x["name"] for x in client.get("/api/subjects").json()] == ["Bio"]
    client.patch(f"/api/subjects/{s['id']}", json={"archived": True})
    assert client.get("/api/subjects").json() == []


@pytest.mark.parametrize("name", ["", "   ", "x" * 81])
def test_bad_subject_name_is_refused(client, name):
    assert client.post("/api/subjects", json={"name": name}).status_code == 422


def test_duplicate_subject_is_refused(client):
    client.post("/api/subjects", json={"name": "Bio"})
    assert client.post("/api/subjects", json={"name": "bio"}).status_code == 409


def test_unknown_subject_is_404(client):
    assert client.patch("/api/subjects/99", json={"name": "x"}).status_code == 404


def test_another_website_cannot_call_the_server(client):
    r = client.post("/api/subjects", json={"name": "Pirate"}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403
    assert client.get("/api/subjects").json() == []


def test_foreign_host_name_is_refused(client):
    assert client.get("/api/subjects", headers={"Host": "evil.example:5055"}).status_code == 403


def test_app_page_itself_is_allowed(client):
    r = client.post("/api/subjects", json={"name": "Bio"}, headers={"Origin": HOST})
    assert r.status_code == 201


def test_backup_made_at_startup_and_restorable(client):
    client.post("/api/subjects", json={"name": "Bio"})
    name = client.post("/api/backups").json()["name"]
    client.post("/api/subjects", json={"name": "Maths"})
    r = client.post("/api/backups/restore", json={"name": name, "source": "local"})
    assert r.status_code == 200
    assert [s["name"] for s in client.get("/api/subjects").json()] == ["Bio"]
    # start + manual + before restore
    assert len(client.get("/api/backups").json()["local"]) == 3


def test_restore_error_is_readable(client):
    r = client.post("/api/backups/restore", json={"name": "../x", "source": "local"})
    assert r.status_code == 400
    assert r.json()["detail"]


def test_theme_serves_a_video_in_parts(client, cfg):
    """The browser asks for ranges to loop a video smoothly."""
    cfg.theme_dir.mkdir()
    (cfg.theme_dir / "study.mp4").write_bytes(b"0123456789")
    assert client.get("/api/theme").json() == ["study.mp4"]
    r = client.get("/theme/study.mp4", headers={"Range": "bytes=2-5"})
    assert (r.status_code, r.content, r.headers["content-type"]) == (206, b"2345", "video/mp4")


def test_theme_lists_images_and_blocks_escape(client, cfg):
    cfg.theme_dir.mkdir()
    (cfg.theme_dir / "cafe.jpg").write_bytes(b"img")
    (cfg.theme_dir / "notes.txt").write_text("non")
    assert client.get("/api/theme").json() == ["cafe.jpg"]
    assert client.get("/theme/cafe.jpg").content == b"img"
    assert client.get("/theme/..%2Fdata%2Fapp.db").status_code == 404
    assert client.get("/theme/notes.txt").status_code == 404


def test_unreadable_database_is_set_aside_and_backup_restorable(cfg, clock):
    with TestClient(create_app(cfg, clock), base_url=HOST) as c:
        c.post("/api/subjects", json={"name": "Bio"})
        name = c.post("/api/backups").json()["name"]
    cfg.db_path.write_bytes(b"n'importe quoi" * 500)
    with TestClient(create_app(cfg, clock), base_url=HOST) as c:
        status = c.get("/api/backups").json()
        assert "set aside" in status["error"]
        assert len(status["local"]) == 2  # no backup of the empty database
        c.post("/api/backups/restore", json={"name": name, "source": "local"})
        assert [s["name"] for s in c.get("/api/subjects").json()] == ["Bio"]
        assert c.get("/api/backups").json()["error"] is None
    assert [p for p in cfg.data_dir.parent.glob("data-abimee-*") if (p / "app.db").exists()]


def test_existing_data_is_backed_up_before_a_migration(cfg, clock, monkeypatch, tmp_path):
    import shutil

    from server import db
    old = tmp_path / "m"
    shutil.copytree(db.MIGRATIONS, old)
    with TestClient(create_app(cfg, clock, migrations=old), base_url=HOST) as c:
        c.post("/api/subjects", json={"name": "Bio"})
    (old / "900_suite.sql").write_text("CREATE TABLE suite(x);")
    with TestClient(create_app(cfg, clock, migrations=old), base_url=HOST) as c:
        reasons = [b["reason"] for b in c.get("/api/backups").json()["local"]]
    assert "avant-migration" in reasons



@pytest.mark.parametrize("method", ["get", "post", "delete"])
def test_api_of_an_absent_module_answers_a_clear_404(client, method):
    r = getattr(client, method)("/api/absent/chose")
    assert r.status_code == 404
    assert "module" in r.json()["detail"]


def test_launched_sessions_isolate_data_and_media(cfg, clock, tmp_path):
    from dataclasses import replace

    from server.local import LocalSession

    other_cfg = replace(cfg, data_dir=tmp_path / "other", backup_dir=tmp_path / "other-backups")
    first = LocalSession(5055, cfg.data_dir)
    second = LocalSession(5056, other_cfg.data_dir)
    assert first.profile != second.profile
    assert first.profile == LocalSession(5057, cfg.data_dir).profile
    cfg.theme_dir.mkdir()
    (cfg.theme_dir / "study.mp4").write_bytes(b"0123456789")

    with (
        TestClient(create_app(cfg, clock, local_session=first), base_url=HOST) as owner,
        TestClient(
            create_app(other_cfg, clock, local_session=second), base_url="http://127.0.0.1:5056"
        ) as other,
    ):
        own = {"Authorization": f"Bearer {first.token}"}
        foreign = {"Authorization": f"Bearer {second.token}"}
        added = owner.post("/api/subjects", json={"name": "Biologie"}, headers=own)
        assert added.status_code == 201
        subject = added.json()
        url = f"/api/subjects/{subject['id']}"

        assert other.get("/api/subjects", headers=foreign).json() == []
        assert owner.get("/api/backups").status_code == 403
        assert owner.get("/api/subjects", params={"media": first.media}).status_code == 403
        assert owner.patch(url, json={"archived": True}, headers=foreign).status_code == 403
        assert owner.patch(url, json={"archived": True}, params={"media": first.media}).status_code == 403
        assert owner.get("/theme/study.mp4", params={"media": second.media}).status_code == 403
        video = owner.get("/theme/study.mp4", params={"media": first.media}, headers={"Range": "bytes=2-5"})
        assert (video.status_code, video.content) == (206, b"2345")
        assert video.headers["cache-control"] == "no-store"
        assert owner.patch(url, json={"archived": True}, headers=own | {"Origin": "http://127.0.0.1:5056"}).status_code == 403
        assert owner.get("/api/subjects", headers=own).json() == [subject]
