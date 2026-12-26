import hashlib
import json
import zipfile

import pytest

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 40


def send(api, name, data):
    return api("POST", "/files", files={"file": (name, data)})


def fetch(client, url):
    r = client.get(url)
    assert r.status_code == 200, r.text
    return r


def test_file_is_stored_by_digest_once(api, client, cfg):
    one, two = send(api, "é t.png", PNG), send(api, "autre.png", PNG)
    sha = hashlib.sha256(PNG).hexdigest()
    assert one["url"] == f"/api/notes/files/{sha}/%C3%A9%20t.png" and one["name"] == "é t.png"
    folder = cfg.data_dir / "modules" / "notes" / "files"
    assert [p.name for p in folder.iterdir()] == [sha]
    for url in (one["url"], two["url"]):
        r = fetch(client, url)
        assert r.content == PNG and r.headers["content-type"] == "image/png"
        assert r.headers["x-content-type-options"] == "nosniff"


@pytest.mark.parametrize("name", ["x.svg", "x.html", "x.xhtml", "x.xml", "x.js", "x", "x.SVG", "x.htm"])
def test_active_content_cannot_run_in_the_app(api, client, name):
    r = fetch(client, send(api, name, b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>")["url"])
    assert "sandbox" in r.headers["content-security-policy"] and "allow-same-origin" not in r.headers["content-security-policy"]
    assert "script-src" not in r.headers["content-security-policy"] and "default-src 'none'" in r.headers["content-security-policy"]
    assert r.headers["content-disposition"].startswith("attachment")
    expected = "image/svg+xml" if name.lower().endswith("svg") else "application/octet-stream"
    assert r.headers["content-type"].split(";")[0] == expected


def test_the_address_cannot_change_the_type(api, client):
    url = send(api, "page.png", b"<html><script>alert(1)</script>")["url"]
    r = fetch(client, url)
    assert r.headers["content-type"] == "image/png" and r.headers["x-content-type-options"] == "nosniff"
    r = fetch(client, url.replace("page.png", "page.html"))
    assert r.headers["content-type"] == "application/octet-stream"


def test_unknown_file_and_bad_digest(client):
    assert client.get(f"/api/notes/files/{'0' * 64}/x.png").status_code == 404
    assert client.get("/api/notes/files/..%2F..%2Fnotes.db/x").status_code == 404


def test_files_are_in_the_backup(api, client, cfg):
    send(api, "a.png", PNG)
    name = client.post("/api/backups").json()["name"]
    manifest = json.loads(zipfile.ZipFile(cfg.backup_dir / name).read("manifest.json"))
    sha = hashlib.sha256(PNG).hexdigest()
    assert manifest["files"][f"modules/notes/files/{sha}"] == sha


def test_empty_file_is_refused(api):
    r = api("POST", "/files", 400, files={"file": ("a.png", b"")})
    assert "empty" in r["detail"]
