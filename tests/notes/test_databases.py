import time

import pytest

from .conftest import para


@pytest.fixture
def base(api):
    return api.page("Examens", kind="database")["id"]


def prop(api, base, type, name="P", **config):
    return api("POST", f"/databases/{base}/properties", json={"name": name, "type": type, "config": config})["id"]


def add(api, base, title="", **kw):
    return api("POST", f"/databases/{base}/rows", json={"title": title, **kw})["id"]


def values(api, base):
    return {r["title"]: r["props"] for r in api("GET", f"/databases/{base}")["rows"]}


OPTIONS = [{"id": "o1", "name": "Facile", "color": "green"}, {"id": "o2", "name": "Dur", "color": "red"}]


def test_new_database_is_ready_to_use(api, base):
    d = api("GET", f"/databases/{base}")
    assert [v["type"] for v in d["views"]] == ["table", "board"]
    status = next(p for p in d["properties"] if p["type"] == "status")
    assert [o["name"] for o in status["config"]["options"]] == ["To do", "In progress", "Done"]
    assert d["rows"] == [] and d["templates"] == []


def test_rows_are_pages_with_values(api, base):
    p = prop(api, base, "number")
    r = add(api, base, "Partiel", props={p: 12.5})
    page = api.get(r)
    assert page["parent_id"] == base and page["props"] == {p: 12.5} and page["serial"] == 1
    assert [x["title"] for x in page["path"]] == ["Examens"]
    assert api.tree() == [("Examens", [])]
    api.write(r, [para("contenu")])
    assert api("GET", "/search?q=contenu")[0]["parent"] == "Examens"


GOOD = [("text", "a", "a"), ("number", 3, 3), ("checkbox", True, True), ("select", "o1", "o1"), ("multi_select", ["o1", "o2"], ["o1", "o2"]),
        ("status", "o1", "o1"), ("url", "https://example.org", "https://example.org"), ("email", "a@b.nl", "a@b.nl"), ("phone", "+31 6", "+31 6"),
        ("date", {"start": "2027-01-05"}, {"start": "2027-01-05", "end": None}),
        ("date", {"start": "2027-01-05T09:30", "end": "2027-01-06T10:00"}, {"start": "2027-01-05T09:30", "end": "2027-01-06T10:00"}),
        ("files", [{"name": "a", "url": "/api/notes/files/" + "a" * 64 + "/a"}], [{"name": "a", "url": "/api/notes/files/" + "a" * 64 + "/a"}])]
BAD = [("number", "douze"), ("number", True), ("checkbox", "oui"), ("select", "inconnu"), ("select", ["o1"]), ("multi_select", "o1"),
       ("multi_select", ["zz"]), ("date", {"start": "demain"}), ("date", {"start": "2027-01-05", "end": "2027-01-01"}), ("date", "2027-01-05"),
       ("files", [{"name": "a", "url": "javascript:alert(1)"}]), ("url", "javascript:alert(1)"), ("text", 3), ("created_time", "x"), ("unique_id", 4)]


@pytest.mark.parametrize("type,value,kept", GOOD)
def test_values_are_kept(api, base, type, value, kept):
    p, r = prop(api, base, type, options=OPTIONS), add(api, base, "x")
    api("PATCH", f"/pages/{r}/props", json={"values": {p: value}})
    assert values(api, base)["x"] == {p: kept}
    api("PATCH", f"/pages/{r}/props", json={"values": {p: None}})
    assert values(api, base)["x"] == {}


@pytest.mark.parametrize("type,value", BAD)
def test_wrong_values_are_refused(api, base, type, value):
    p, r = prop(api, base, type, options=OPTIONS), add(api, base, "x")
    api("PATCH", f"/pages/{r}/props", 422, json={"values": {p: value}})
    assert values(api, base)["x"] == {}


def test_two_edits_of_different_columns_both_stay(api, base):
    p, q, r = prop(api, base, "text"), prop(api, base, "number"), add(api, base, "x")
    api("PATCH", f"/pages/{r}/props", json={"values": {p: "a"}})
    api("PATCH", f"/pages/{r}/props", json={"values": {q: 2}})
    assert values(api, base)["x"] == {p: "a", q: 2}


def test_unknown_column_type_is_refused(api, base):
    api("POST", f"/databases/{base}/properties", 422, json={"name": "x", "type": "unsupported"})


def test_changing_a_type_converts_what_it_can(api, base):
    p = prop(api, base, "text")
    for t, v in (("a", "12"), ("b", "3,5"), ("c", "douze")):
        add(api, base, t, props={p: v})
    refused = api("PATCH", f"/properties/{p}", 409, json={"type": "number"})
    assert "1 value" in refused["detail"]
    assert values(api, base)["a"] == {p: "12"}
    api("PATCH", f"/properties/{p}", json={"type": "number", "force": True})
    assert values(api, base) == {"a": {p: 12}, "b": {p: 3.5}, "c": {}}


def test_text_to_select_and_back(api, base):
    p = prop(api, base, "text")
    for t, v in (("a", "Dur"), ("b", "Dur"), ("c", "Facile")):
        add(api, base, t, props={p: v})
    api("PATCH", f"/properties/{p}", json={"type": "select"})
    d = api("GET", f"/databases/{base}")
    options = {o["id"]: o["name"] for o in next(x for x in d["properties"] if x["id"] == p)["config"]["options"]}
    assert [options[r["props"][p]] for r in d["rows"]] == ["Dur", "Dur", "Facile"]
    api("PATCH", f"/properties/{p}", json={"type": "multi_select"})
    api("PATCH", f"/properties/{p}", json={"type": "text"})
    assert values(api, base) == {"a": {p: "Dur"}, "b": {p: "Dur"}, "c": {p: "Facile"}}


def test_deleting_a_column_removes_its_values(api, base):
    p, q = prop(api, base, "text"), prop(api, base, "text")
    add(api, base, "a", props={p: "x", q: "y"})
    api("DELETE", f"/properties/{p}")
    assert values(api, base) == {"a": {q: "y"}}


def test_column_and_view_edits(api, base):
    p = prop(api, base, "text", "Avant")
    api("PATCH", f"/properties/{p}", json={"name": "Après"})
    ids = [x["id"] for x in api("GET", f"/databases/{base}")["properties"]]
    api("PUT", f"/databases/{base}/properties/order", json={"ids": [p, *[i for i in ids if i != p]]})
    assert api("GET", f"/databases/{base}")["properties"][0]["name"] == "Après"
    v = api("POST", f"/databases/{base}/views", json={"name": "Dates", "type": "calendar", "config": {"date": p}})["id"]
    api("PATCH", f"/views/{v}", json={"config": {"date": None}, "name": "Agenda"})
    last = api("GET", f"/databases/{base}")["views"][-1]
    assert (last["name"], last["config"]) == ("Agenda", {"date": None})
    api("DELETE", f"/views/{v}")
    views = api("GET", f"/databases/{base}")["views"]
    assert len(views) == 2
    api("DELETE", f"/views/{views[0]['id']}")
    api("DELETE", f"/views/{views[1]['id']}", 400)


def test_templates_fill_new_rows(api, base):
    p = prop(api, base, "text")
    t = api("POST", f"/databases/{base}/rows", json={"title": "Fiche", "is_template": True, "props": {p: "v"}})["id"]
    api.write(t, [para("Plan")])
    api("PATCH", f"/pages/{t}", json={"icon": "★"})
    assert api("GET", f"/databases/{base}")["rows"] == []
    assert [x["title"] for x in api("GET", f"/databases/{base}")["templates"]] == ["Fiche"]
    r = api.get(add(api, base, template_id=t))
    assert (r["title"], r["icon"], r["props"], r["content"], r["serial"]) == ("Fiche", "★", {p: "v"}, [para("Plan")], 1)
    assert api("GET", "/search?q=plan")[0]["id"] == r["id"]


def test_serial_numbers_are_never_reused(api, base):
    a, b = add(api, base, "a"), add(api, base, "b")
    api("DELETE", f"/pages/{b}")
    api("DELETE", f"/trash/{b}")
    assert api.get(add(api, base, "c"))["serial"] == 3
    page = api.page("Page")["id"]
    api.move(page, parent=base)
    assert api.get(page)["serial"] == 4 and api.get(a)["serial"] == 1


def test_a_database_cannot_be_an_item(api, base):
    other = api.page("Autre", kind="database")["id"]
    api.move(other, parent=base, expect=400)
    api("POST", "/pages", 400, json={"parent_id": base, "kind": "database"})


def test_duplicating_a_database_keeps_it_independent(api, base):
    p = prop(api, base, "select", options=OPTIONS)
    d = api("GET", f"/databases/{base}")
    api("PATCH", f"/views/{d['views'][0]['id']}", json={"config": {"sorts": [{"prop": p, "dir": "asc"}]}})
    add(api, base, "a", props={p: "o1"})
    copy = api("POST", f"/pages/{base}/duplicate")["id"]
    d2 = api("GET", f"/databases/{copy}")
    p2 = next(x for x in d2["properties"] if x["name"] == "P")["id"]
    assert p2 != p and d2["rows"][0]["props"] == {p2: "o1"}
    assert d2["views"][0]["config"]["sorts"] == [{"prop": p2, "dir": "asc"}]
    api("DELETE", f"/properties/{p2}")
    assert values(api, base) == {"a": {p: "o1"}}
    api("POST", f"/pages/{copy}/duplicate")


def test_reordering_and_trashing_rows(api, base):
    a, b, c = (add(api, base, t) for t in "abc")
    api.move(c, parent=base, first=True)
    api("DELETE", f"/pages/{a}")
    assert [r["title"] for r in api("GET", f"/databases/{base}")["rows"]] == ["c", "b"]


def test_a_page_is_not_a_database(api):
    api("GET", f"/databases/{api.page('A')['id']}", 404)


def test_two_thousand_rows_stay_fast(api, base):
    p = prop(api, base, "number")
    api("POST", f"/databases/{base}/rows/bulk", json={"rows": [{"title": f"Ligne {i}", "props": {p: i}} for i in range(2000)]})
    start = time.perf_counter()
    rows = api("GET", f"/databases/{base}")["rows"]
    assert len(rows) == 2000 and rows[-1]["props"][p] == 1999
    api.move(rows[-1]["id"], parent=base, first=True)
    assert time.perf_counter() - start < 1


def test_relations_and_calculated_columns_follow_live_rows(api, base):
    source = api.page("Assignments", kind="database")["id"]
    hours = prop(api, source, "number", "Hours")
    first = add(api, source, "First", props={hours: 2})
    second = add(api, source, "Second", props={hours: 4})
    relation = prop(api, base, "relation", "Assignments", database=source)
    total = prop(api, base, "rollup", "Total", relation=relation, property=hours, aggregate="sum")
    cost = prop(api, base, "formula", "Cost", expression="[Total] * (15 + 5)")
    row = add(api, base, "Weekend", props={relation: [first, second, first]})

    read = api("GET", f"/databases/{base}")["rows"][0]
    assert read["props"] == {relation: [first, second], total: 6, cost: 120}
    assert read["relations"][relation] == [{"id": first, "title": "First"}, {"id": second, "title": "Second"}]
    assert api.get(row)["props"] == {relation: [first, second]}
    api("PATCH", f"/pages/{row}/props", 422, json={"values": {relation: [row]}})
    api("PATCH", f"/pages/{row}/props", 422, json={"values": {cost: None}})
    api("PATCH", f"/properties/{total}", json={"name": "Total hours"})
    api("PATCH", f"/pages/{second}/props", json={"values": {hours: 8}})
    assert values(api, base)["Weekend"][cost] == 200
    api("DELETE", f"/pages/{first}")
    assert values(api, base)["Weekend"] == {relation: [second], total: 8, cost: 160}


def test_copy_remaps_self_relation_and_formula_columns(api, base):
    qty = prop(api, base, "number", "Quantity")
    relation = prop(api, base, "relation", "Items", database=base)
    total = prop(api, base, "rollup", "Total", relation=relation, property=qty, aggregate="average")
    prop(api, base, "formula", "Double", expression="[Total] * 2")
    source = add(api, base, "Task", props={qty: 4})
    add(api, base, "Overview", props={relation: [source]})
    copied_id = api("POST", f"/pages/{base}/duplicate")["id"]
    copied = api("GET", f"/databases/{copied_id}")
    columns = {p["name"]: p["id"] for p in copied["properties"]}
    rows = {r["title"]: r for r in copied["rows"]}
    assert rows["Overview"]["props"] == {
        columns["Items"]: [rows["Task"]["id"]], columns["Total"]: 4, columns["Double"]: 8,
    }
    assert values(api, base)["Overview"][total] == 4


def test_formula_requires_supported_math_and_known_numeric_columns(api, base):
    for expression in ("[Missing] + 2", "sum(2, 3)", "2 ** 8", "3 +"):
        api("POST", f"/databases/{base}/properties", 422,
            json={"name": "Test", "type": "formula", "config": {"expression": expression}})
    prop(api, base, "formula", "Undefined", expression="1 / 0")
    first = prop(api, base, "formula", "First")
    prop(api, base, "formula", "Second", expression="[First] + 2")
    api("PATCH", f"/properties/{first}", json={"config": {"expression": "[Second] + 1"}})
    add(api, base, "Row")
    assert values(api, base)["Row"] == {}
