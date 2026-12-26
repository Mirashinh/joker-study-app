import pytest
from fastapi.testclient import TestClient

from server.app import create_app

HOST = "http://127.0.0.1:5055"


@pytest.fixture
def app(cfg, clock):
    return create_app(cfg, clock, only={"notes"})


@pytest.fixture
def client(app):
    with TestClient(app, base_url=HOST) as c:
        assert c.get("/api/health").json() == {"app": "joker-study", "modules": ["notes"], "broken": {}}
        yield c


class Api:
    """Shortcuts: each call checks the expected code and returns the JSON."""

    def __init__(self, client):
        self.c = client

    def __call__(self, method, path, expect=(200, 201, 204), **kw):
        r = self.c.request(method, f"/api/notes{path}", **kw)
        codes = expect if isinstance(expect, tuple) else (expect,)
        assert r.status_code in codes, f"{method} {path} : {r.status_code} {r.text[:500]}"
        return r.json() if r.content and "json" in r.headers.get("content-type", "") else r

    def page(self, title="", parent=None, **kw):
        return self("POST", "/pages", json={"title": title, "parent_id": parent, **kw})

    def get(self, id):
        return self("GET", f"/pages/{id}")

    def write(self, id, content, rev=None, **kw):
        rev = self.get(id)["rev"] if rev is None else rev
        return self("PUT", f"/pages/{id}/body", json={"rev": rev, "content": content}, **kw)

    def move(self, id, parent=None, after=None, first=False, expect=204):
        return self("POST", f"/pages/{id}/move", expect, json={"parent_id": parent, "after_id": after, "first": first})

    def tree(self):
        """Tree as nested lists: [("A", [("B", [])])]."""
        pages = self("GET", "/tree")

        def level(parent):
            return [(p["title"], level(p["id"])) for p in pages if p["parent_id"] == parent]
        return level(None)


@pytest.fixture
def api(client):
    return Api(client)


def para(*content, **kw):
    return {"id": kw.pop("id", "b1"), "type": "paragraph", "props": {}, "children": [],
            "content": [c if isinstance(c, dict) else {"type": "text", "text": c, "styles": {}} for c in content], **kw}


def link(page_id):
    return {"type": "pageLink", "props": {"pageId": page_id, "label": ""}}
