import sqlite3

import pytest
from fastapi.testclient import TestClient

from server.app import create_app

from .conftest import HOST, Api, link, para


def test_nested_pages_and_order(api):
    a = api.page("A")["id"]
    b = api.page("B", a)["id"]
    api.page("C", b)
    api.page("D")
    assert api.tree() == [("A", [("B", [("C", [])])]), ("D", [])]


def test_move_reorders_and_nests(api):
    a, b, c = (api.page(t)["id"] for t in "ABC")
    api.move(c, first=True)
    assert [t for t, _ in api.tree()] == ["C", "A", "B"]
    api.move(c, after=a)
    assert [t for t, _ in api.tree()] == ["A", "C", "B"]
    api.move(b, parent=a)
    assert api.tree() == [("A", [("B", [])]), ("C", [])]


def test_move_refuses_cycles(api):
    a = api.page("A")["id"]
    b = api.page("B", a)["id"]
    c = api.page("C", b)["id"]
    for target in (a, b, c):
        r = api.move(a, parent=target, expect=400)
        assert "itself" in r["detail"]
    assert api.tree() == [("A", [("B", [("C", [])])])]


def test_move_refuses_unknown_or_trashed_parent(api):
    a, b = api.page("A")["id"], api.page("B")["id"]
    api.move(a, parent=999, expect=404)
    api("DELETE", f"/pages/{b}", 204)
    api.move(a, parent=b, expect=404)


def test_save_increments_revision_and_refuses_stale_one(api):
    p = api.page("A")
    assert p["rev"] == 1
    r = api.write(p["id"], [para("un")], rev=1)
    assert r["rev"] == 2
    refused = api.write(p["id"], [para("deux")], rev=1, expect=409)
    assert "elsewhere" in refused["detail"]
    assert api.get(p["id"])["content"] == [para("un")]


def test_saving_only_the_title_keeps_the_content(api):
    p = api.page("A")["id"]
    api.write(p, [para("un")])
    api("PUT", f"/pages/{p}/body", json={"rev": 2, "title": "Neuf"})
    page = api.get(p)
    assert (page["title"], page["content"], page["rev"]) == ("Neuf", [para("un")], 3)


def test_metadata_does_not_touch_the_revision(api, client):
    subject = client.post("/api/subjects", json={"name": "Algèbre"}).json()["id"]
    p = api.page("A")["id"]
    api("PATCH", f"/pages/{p}", json={"icon": "★", "cover": "/theme/cafe.jpg", "favourite": True, "full_width": True,
                                      "small_text": True, "subject_id": subject, "title": "Z"})
    page = api.get(p)
    assert page["rev"] == 1
    assert (page["icon"], page["cover"], page["favourite"], page["subject_id"]) == ("★", "/theme/cafe.jpg", True, subject)
    api("PATCH", f"/pages/{p}", json={"icon": None, "subject_id": None})
    page = api.get(p)
    assert (page["icon"], page["subject_id"], page["title"]) == (None, None, "Z")


def test_cover_and_icon_must_be_local(api):
    p = api.page("A")["id"]
    for bad in ("javascript:alert(1)", "https://example.com/x.png", "/api/subjects"):
        api("PATCH", f"/pages/{p}", 422, json={"cover": bad})


def test_links_follow_renames_and_give_backlinks(api):
    a, b = api.page("Vecteurs")["id"], api.page("Cours")["id"]
    api.write(b, [para("Voir ", link(a))])
    assert [(x["id"], x["title"]) for x in api.get(a)["backlinks"]] == [(b, "Cours")]
    api("PATCH", f"/pages/{a}", json={"title": "Espaces vectoriels"})
    assert api("GET", f"/titles?ids={a},999") == [
        {"id": a, "title": "Espaces vectoriels", "icon": None, "kind": "page", "trashed": False}]
    api.write(b, [para("Plus rien")])
    assert api.get(a)["backlinks"] == []


def test_backlinks_from_nested_blocks_tables_and_urls(api):
    a, b = api.page("But")["id"], api.page("Source")["id"]
    table = {"id": "t", "type": "table", "props": {}, "children": [], "content": {"type": "tableContent", "rows": [
        {"cells": [{"type": "tableCell", "props": {}, "content": [link(a)]}]}]}}
    url = {"type": "link", "href": f"#/notes/{a}", "content": [{"type": "text", "text": "x", "styles": {}}]}
    sub = {"id": "s", "type": "pageBlock", "props": {"pageId": a}, "children": []}
    for block in (para("x", children=[para(link(a))]), table, para(url), sub):
        api.write(b, [])
        assert api.get(a)["backlinks"] == []
        api.write(b, [block])
        assert [x["id"] for x in api.get(a)["backlinks"]] == [b]


def test_link_to_a_missing_page_does_not_break_saving(api):
    b = api.page("Source")["id"]
    api.write(b, [para(link(999))])
    assert api.get(b)["rev"] == 2


def test_search_ignores_accents_and_finds_prefixes(api):
    a = api.page("Théorème de Pythagore")["id"]
    b = api.page("Autre")["id"]
    api.write(b, [para("La règle de Cramer sert aux systèmes")])
    assert [r["id"] for r in api("GET", "/search?q=theoreme")] == [a]
    hit = api("GET", "/search?q=REGLE cram")[0]
    assert hit["id"] == b
    assert "\x02règle\x03" in hit["snippet"]
    assert api("GET", "/search?q=absent") == []


@pytest.mark.parametrize("q", ['"', "a AND", "x*y", "NEAR(", "-", "titre:", "l'eau", "()", "^a"])
def test_search_accepts_any_text(api, q):
    api.page("a")
    api("GET", "/search", params={"q": q})


def test_search_puts_title_matches_first(api):
    a, b = api.page("Divers")["id"], api.page("Matrice")["id"]
    api.write(a, [para("matrice matrice matrice matrice")])
    assert [r["id"] for r in api("GET", "/search?q=matrice")] == [b, a]


def test_search_finds_equations_and_code(api):
    a = api.page("A")["id"]
    api.write(a, [{"id": "e", "type": "equation", "props": {}, "children": [],
                   "content": [{"type": "text", "text": "\\lambda", "styles": {}}]},
                  para({"type": "inlineEquation", "props": {}, "content": "\\sigma"})])
    assert api("GET", "/search?q=lambda")[0]["id"] == a
    assert api("GET", "/search?q=sigma")[0]["id"] == a


def test_trash_restore_and_permanent_deletion(api):
    a = api.page("A")["id"]
    b = api.page("Bananes", a)["id"]
    api("DELETE", f"/pages/{a}", 204)
    assert api.tree() == []
    assert api("GET", "/search?q=bananes") == []
    assert api("GET", "/recent") == []
    assert [(t["id"], t["inside"]) for t in api("GET", "/trash")] == [(a, 1)]
    assert api.get(b)["trashed"] is True
    api("POST", f"/pages/{a}/restore")
    assert api.tree() == [("A", [("Bananes", [])])]
    assert api("GET", "/search?q=bananes")[0]["id"] == b
    api("DELETE", f"/trash/{a}", 404)  # not in the trash: nothing is deleted
    api("DELETE", f"/pages/{a}", 204)
    api("DELETE", f"/trash/{a}", 204)
    api("GET", f"/pages/{b}", 404)
    assert api("GET", "/trash") == []


def test_child_trashed_first_survives_its_parent(api):
    a = api.page("A")["id"]
    b = api.page("B", a)["id"]
    api("DELETE", f"/pages/{b}", 204)
    api("DELETE", f"/pages/{a}", 204)
    api("DELETE", f"/trash/{a}", 204)
    assert [t["id"] for t in api("GET", "/trash")] == [b]
    api("POST", f"/pages/{b}/restore")
    assert api.tree() == [("B", [])]


def test_restoring_a_child_of_a_trashed_parent_puts_it_at_the_root(api):
    a = api.page("A")["id"]
    b = api.page("B", a)["id"]
    api("DELETE", f"/pages/{b}", 204)
    api("DELETE", f"/pages/{a}", 204)
    api("POST", f"/pages/{b}/restore")
    assert api.tree() == [("B", [])]


def test_a_trashed_page_cannot_be_written(api):
    a = api.page("A")["id"]
    api("DELETE", f"/pages/{a}", 204)
    r = api.write(a, [para("x")], rev=1, expect=409)
    assert "trash" in r["detail"]


def test_duplicate_copies_the_subtree_and_its_inner_links(api):
    a = api.page("A")["id"]
    b = api.page("B", a)["id"]
    out = api.page("Dehors")["id"]
    api.write(a, [para(link(b), link(out)), {"id": "s", "type": "pageBlock", "props": {"pageId": b}, "children": []}])
    copy = api("POST", f"/pages/{a}/duplicate")
    assert [t for t, _ in api.tree()] == ["A", "A (copie)", "Dehors"]
    page = api.get(copy["id"])
    child = page["children"][0]["id"]
    assert child != b
    assert [c["props"]["pageId"] for c in page["content"][0]["content"]] == [child, out]
    assert page["content"][1]["props"]["pageId"] == child
    assert api.get(a)["content"][0]["content"][0]["props"]["pageId"] == b


def test_history_keeps_older_text_and_restores_it(api, clock):
    a = api.page("A")["id"]
    api.write(a, [para("un")])
    clock.advance(minutes=11)
    api.write(a, [para("deux")])
    clock.advance(minutes=1)
    api.write(a, [para("trois")])
    versions = api("GET", f"/pages/{a}/versions")
    assert len(versions) == 1
    assert api("GET", f"/versions/{versions[0]['id']}")["content"] == [para("un")]
    rev = api("POST", f"/versions/{versions[0]['id']}/restore")["rev"]
    page = api.get(a)
    assert page["content"] == [para("un")] and page["rev"] == rev == 5
    latest = api("GET", f"/pages/{a}/versions")[0]  # the replaced version is kept
    assert api("GET", f"/versions/{latest['id']}")["content"] == [para("trois")]


def test_history_keeps_a_big_deletion_even_soon_after(api):
    a = api.page("A")["id"]
    api.write(a, [para("long texte " * 100)])
    api.write(a, [])
    versions = api("GET", f"/pages/{a}/versions")
    assert "long texte" in api("GET", f"/versions/{versions[0]['id']}")["content"][0]["content"][0]["text"]


def test_a_conflict_winner_keeps_the_other_text_in_history(api):
    a = api.page("A")["id"]
    api.write(a, [para("autre")])
    api("PUT", f"/pages/{a}/body", json={"rev": 2, "content": [para("mien")], "keep": True})
    v = api("GET", f"/pages/{a}/versions")[0]
    assert api("GET", f"/versions/{v['id']}")["content"] == [para("autre")]


def test_a_losing_copy_can_be_put_in_the_history(api):
    a = api.page("A")["id"]
    api("POST", f"/pages/{a}/versions", json={"title": "A", "content": [para("perdant")]})
    v = api("GET", f"/pages/{a}/versions")[0]
    assert api("GET", f"/versions/{v['id']}")["content"] == [para("perdant")]


def test_history_thins_out_after_a_week(api, clock):
    a = api.page("A")["id"]
    for i in range(6):
        clock.advance(hours=1)
        api.write(a, [para(f"v{i}")])
    assert len(api("GET", f"/pages/{a}/versions")) == 5
    clock.advance(days=8)
    api.write(a, [para("plus tard")])
    assert len(api("GET", f"/pages/{a}/versions")) == 2


def test_recent_pages_come_newest_first(api, clock):
    a, b = api.page("A")["id"], api.page("B")["id"]
    clock.advance(minutes=1)
    api.write(a, [para("x")])
    assert [r["id"] for r in api("GET", "/recent")] == [a, b]


def test_search_service_for_other_modules(app, api):
    a = api.page("Noyau d'une application")["id"]
    api.write(a, [para("Le noyau est un sous-espace")])
    hits = app.state.call("notes.search", "noyau")
    assert hits[0]["href"] == f"/notes/{a}" and hits[0]["title"] == "Noyau d'une application"
    assert hits[0]["text"] == "Le noyau est un sous-espace"
    assert app.state.call("notes.search", "noyau", limit=0) == []


def test_data_survives_a_restart_and_a_restore(cfg, clock, api, client):
    a = api.page("A")["id"]
    api.write(a, [para("un")])
    name = client.post("/api/backups").json()["name"]
    api.write(a, [para("deux")])
    client.post("/api/backups/restore", json={"name": name, "source": "local"}).raise_for_status()
    assert api.get(a)["content"] == [para("un")]
    with TestClient(create_app(cfg, clock, only={"notes"}), base_url=HOST) as again:
        assert Api(again).get(a)["content"] == [para("un")]


def test_opening_the_database_twice_does_not_replay_migrations(cfg, clock, api):
    api.page("A")
    with TestClient(create_app(cfg, clock, only={"notes"}), base_url=HOST) as again:
        assert Api(again).tree() == [("A", [])]
    db = sqlite3.connect(cfg.data_dir / "modules" / "notes" / "notes.db")
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    assert db.execute("PRAGMA user_version").fetchone()[0] >= 1


def test_deep_nesting_does_not_crash(api):
    parent = None
    for i in range(120):
        parent = api.page(f"p{i}", parent)["id"]
    assert len(api.get(parent)["path"]) == 119


def test_invalid_content_is_refused(api):
    a = api.page("A")["id"]
    for bad in ("texte", [1], [{"id": "x"}]):
        api("PUT", f"/pages/{a}/body", 422, json={"rev": 1, "content": bad})
