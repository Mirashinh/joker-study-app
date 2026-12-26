import io
import json
import zipfile

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 40


def send(api, files, parent=None):
    return api("POST", "/import", files=[("files", (p.split("/")[-1], data)) for p, data in files.items()],
               data={"paths": json.dumps(list(files)), "parent_id": str(parent or "")})


VAULT = {
    "Coffre/Algèbre/Matrices.md": "# Matrices\nVoir [[Espaces]] et [[Algèbre]]\n\n![[plan.png]]".encode(),
    "Coffre/Algèbre/Algèbre.md": "Accueil du dossier : [[Matrices#Rang|rang]]".encode(),
    "Coffre/Espaces.md": "Lien mort : [[Rien]]\n#tag".encode(),
    "Coffre/img/plan.png": PNG,
    "Coffre/img/seul.png": PNG + b"1",
    "Coffre/.obsidian/app.json": b"{}",
    "Coffre/plan.canvas": b"{}",
}


def test_folder_becomes_a_tree_with_working_links(api):
    r = send(api, VAULT)
    title, children = api.tree()[0]
    assert title == "Coffre"
    assert children == [("Algèbre", [("Matrices", [])]), ("Espaces", [])]
    pages = {p["title"]: p["id"] for p in api("GET", "/tree")}
    matrices = api.get(pages["Matrices"])
    ids = [c["props"]["pageId"] for b in matrices["content"] if isinstance(b.get("content"), list) for c in b["content"] if c["type"] == "pageLink"]
    assert ids == [pages["Espaces"], pages["Algèbre"]]
    assert {b["title"] for b in matrices["backlinks"]} == {"Algèbre"}
    assert r["pages"] == 3 and r["files"] == 1 and r["id"] == pages["Coffre"]


def test_the_report_says_everything_that_was_not_converted(api):
    r = send(api, VAULT)
    seen = {(i["path"].split("/")[-1], i["kind"]) for i in r["issues"]}
    assert seen == {("Espaces.md", "link"), ("Espaces.md", "tag"), ("Algèbre.md", "anchor"),
                    ("seul.png", "unused file"), ("plan.canvas", "unsupported format")}
    assert r["ignored"] == 1
    report = json.dumps(api.get(r["id"])["content"], ensure_ascii=False)
    for text in ("[[Rien]]", "seul.png", "plan.canvas", "Import report"):
        assert text in report


def test_single_file_goes_straight_to_the_chosen_place(api):
    parent = api.page("Cours")["id"]
    r = send(api, {"Leçon 1.md": b"Bonjour"}, parent)
    assert api.tree() == [("Cours", [("Leçon 1", [])])]
    assert api.get(r["id"])["content"][0]["content"][0]["text"] == "Bonjour"
    assert r["issues"] == []


def test_same_names_in_two_folders(api):
    send(api, {"C/a/Note.md": b"A [[b/Note]]", "C/b/Note.md": b"B [[Note]]"})
    pages = api("GET", "/tree")
    notes = {next(p["title"] for p in pages if p["id"] == n["parent_id"]): n["id"] for n in pages if n["title"] == "Note"}
    target = api.get(notes["a"])["content"][0]["content"][1]["props"]["pageId"]
    assert target == notes["b"]


def test_unreadable_text_is_reported_not_lost(api):
    r = send(api, {"C/latin.md": "Théorème".encode("latin-1"), "C/ok.md": b"x"})
    assert [i["kind"] for i in r["issues"]] == ["encoding"]
    assert api("GET", "/search?q=theoreme")


def test_nothing_to_import(api):
    r = api("POST", "/import", 400, files=[("files", ("a.zip", b"x"))], data={"paths": '["a.zip"]'})
    assert "Markdown" in r["detail"]
    assert api.tree() == []


def test_many_files(api):
    r = send(api, {f"C/{i}.md": b"x" for i in range(1500)})
    assert r["pages"] == 1500


def test_export_markdown(api, client):
    r = send(api, {"Leçon.md": "# Titre\n\n- **a**".encode()})
    out = client.get(f"/api/notes/pages/{r['id']}/export")
    assert out.text == "# Titre\n\n- **a**\n"
    assert "Le%C3%A7on.md" in out.headers["content-disposition"]


def test_export_with_images_is_a_zip(api, client):
    r = send(api, {"C/a.md": b"![[p.png]]", "C/p.png": PNG})
    page = next(p["id"] for p in api("GET", "/tree") if p["title"] == "a")
    assert r["files"] == 1
    out = client.get(f"/api/notes/pages/{page}/export")
    z = zipfile.ZipFile(io.BytesIO(out.content))
    assert sorted(z.namelist()) == ["a.md", "fichiers/p.png"]
    assert z.read("fichiers/p.png") == PNG and z.read("a.md").decode().strip() == "![](fichiers/p.png)"


def test_export_of_a_database(api, client):
    base = api.page("Examens", kind="database")["id"]
    status = api("GET", f"/databases/{base}")["properties"][0]["id"]
    api("POST", f"/databases/{base}/rows", json={"title": "Partiel", "props": {status: "done"}})
    text = client.get(f"/api/notes/pages/{base}/export").text
    assert "| Name | Status | Tags |" in text and "| Partiel | Done |  |" in text
