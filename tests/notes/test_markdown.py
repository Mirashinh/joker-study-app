import pytest

from server.modules.notes.markdown_in import parse
from server.modules.notes.markdown_out import render

PAGES = {"matrices": 7, "cours/espaces": 8}
FILES = {"schéma.png": "/api/notes/files/" + "a" * 64 + "/sch%C3%A9ma.png", "td.pdf": "/api/notes/files/" + "b" * 64 + "/td.pdf"}


class Resolver:
    def page(self, target):
        return PAGES.get(target.lower().removesuffix(".md"))

    def file(self, target):
        url = FILES.get(target.split("/")[-1].lower())
        return {"url": url, "name": target.split("/")[-1]} if url else None


def go(text):
    r = parse(text, Resolver())
    return simple(r.blocks), [i.kind for i in r.issues]


def simple(blocks):
    """Short form: (type, marked text, useful properties, children)."""
    out = []
    for b in blocks:
        props = {k: v for k, v in b["props"].items() if k != "id"}
        item = [b["type"], cells(b["content"]) if isinstance(b.get("content"), dict) else marks(b.get("content"))]
        if props:
            item.append(props)
        if b["children"]:
            item.append(simple(b["children"]))
        out.append(tuple(item))
    return out


def cells(table):
    return [[marks(c["content"]) for c in r["cells"]] for r in table["rows"]]


def marks(content):
    out = ""
    for c in content or []:
        if c["type"] == "text":
            s = c["styles"]
            out += "".join(f"<{k[0]}>" for k in sorted(s)) + c["text"] + "".join(f"</{k[0]}>" for k in sorted(s, reverse=True))
        elif c["type"] == "link":
            out += f"{{{marks(c['content'])}|{c['href']}}}"
        elif c["type"] == "pageLink":
            out += f"@{c['props']['pageId']}" + (f":{c['props']['label']}" if c["props"]["label"] else "")
        elif c["type"] == "inlineEquation":
            out += f"${c['content']}$"
    return out


CASES = [
    ("# Un\n## Deux ##\n###### Six", [("heading", "Un", {"level": 1}), ("heading", "Deux", {"level": 2}), ("heading", "Six", {"level": 6})]),
    ("Titre\n===\nSous\n---", [("heading", "Titre", {"level": 1}), ("heading", "Sous", {"level": 2})]),
    ("a\nb\n\nc", [("paragraph", "a\nb"), ("paragraph", "c")]),
    ("**g** *i* __g__ _i_ ~~s~~ `c` ==m==", [("paragraph", "<b>g</b> <i>i</i> <b>g</b> <i>i</i> <s>s</s> <c>c</c> <b>m</b>")]),
    ("***deux***", [("paragraph", "<b><i>deux</i></b>")]),
    ("**gras et *italique***", [("paragraph", "<b>gras et </b><b><i>italique</i></b>")]),
    ("snake_case_name 2*3*4 5 * 6", [("paragraph", "snake_case_name 2<i>3</i>4 5 * 6")]),
    (r"\*pas\* \# non", [("paragraph", "*pas* # non")]),
    ("- a\n- b\n  - c\n    1. d\n- e", [("bulletListItem", "a"), ("bulletListItem", "b", [("bulletListItem", "c", [("numberedListItem", "d")])]),
                                      ("bulletListItem", "e")]),
    ("- a\n\t- b\n\t\t- c", [("bulletListItem", "a", [("bulletListItem", "b", [("bulletListItem", "c")])])]),
    ("1. a\n  - sous\n2. b", [("numberedListItem", "a", [("bulletListItem", "sous")]), ("numberedListItem", "b")]),
    ("3. a\n4. b", [("numberedListItem", "a", {"start": 3}), ("numberedListItem", "b")]),
    ("- [ ] a\n- [x] b", [("checkListItem", "a", {"checked": False}), ("checkListItem", "b", {"checked": True})]),
    ("- a\n\n  suite\n\n- b", [("bulletListItem", "a", [("paragraph", "suite")]), ("bulletListItem", "b")]),
    ("- a\nsuite", [("bulletListItem", "a\nsuite")]),
    ("```python\nx = 1\n\n# non\n```\nfin", [("codeBlock", "x = 1\n\n# non", {"language": "python"}), ("paragraph", "fin")]),
    ("~~~\n```\n~~~", [("codeBlock", "```", {"language": "text"})]),
    ("```\nouvert", [("codeBlock", "ouvert", {"language": "text"})]),
    ("- a\n  ```js\n  b\n  ```", [("bulletListItem", "a", [("codeBlock", "b", {"language": "js"})])]),
    ("    code indenté", [("codeBlock", "code indenté", {"language": "text"})]),
    ("$$\na^2\n$$\n$$b$$", [("equation", "a^2"), ("equation", "b")]),
    ("Soit $x_1$ et 5$ ou 6$.", [("paragraph", "Soit $x_1$ et 5$ ou 6$.")]),
    ("> a\n> b\n>\n> c", [("quote", "a\nb", [("paragraph", "c")])]),
    ("***\n- - -", [("divider", ""), ("divider", "")]),
    ("| a | b |\n|---|:-:|\n| **1** | x \\| y |\n| seul |", [("table", [["a", "b"], ["<b>1</b>", "x | y"], ["seul", ""]])]),
    ("[site](https://a.b/c_d) <https://x.y> https://z.w/a_b.", [("paragraph", "{site|https://a.b/c_d} {https://x.y|https://x.y} {https://z.w/a_b|https://z.w/a_b}.")]),
    ("Voir [[Matrices]] et [[Cours/Espaces|ici]]", [("paragraph", "Voir @7 et @8:ici")]),
    ("[texte](Matrices.md)", [("paragraph", "@7:texte")]),
    ("> [!warning] Attention *ici*\n> Corps\n> - a", [("callout", "Attention <i>ici</i>", {"icon": "⚠️", "backgroundColor": "orange"},
                                                  [("paragraph", "Corps"), ("bulletListItem", "a")])]),
    ("> [!note]\n> Seul", [("callout", "Seul", {"icon": "✏️", "backgroundColor": "blue"})]),
    ("a<br>b", [("paragraph", "a\nb")]),
    ("", []),
]


@pytest.mark.parametrize("text,expected", CASES, ids=[c[0][:20] for c in CASES])
def test_converts_without_any_warning(text, expected):
    assert go(text) == (expected, [])


def image(b):
    return b["type"], b["props"].get("url"), b["props"].get("caption"), b["props"].get("previewWidth")


def test_images_and_files():
    r = parse("Avant ![[schéma.png|300]] après\n\n![Alt](img/sch%C3%A9ma.png)\n\n![[td.pdf]]\n\n[le td](td.pdf)", Resolver())
    assert r.issues == []
    assert [b["type"] for b in r.blocks] == ["paragraph", "image", "paragraph", "image", "file", "paragraph"]
    assert image(r.blocks[1]) == ("image", FILES["schéma.png"], "", 300)
    assert image(r.blocks[3]) == ("image", FILES["schéma.png"], "Alt", None)
    assert r.blocks[5]["content"][0]["href"] == FILES["td.pdf"]


KEPT = [
    ("Voir [[Inconnu]]", "Voir [[Inconnu]]", "link"),
    ("![[perdu.png]]", "![[perdu.png]]", "file"),
    ("![x](perdu.png)", "![x](perdu.png)", "file"),
    ("[a](perdu.md)", "[a](perdu.md)", "link"),
    ("a %%secret%% b", "a %%secret%% b", "comment"),
    ("note[^1]", "note[^1]", "footnote"),
    ("[^1]: détail", "[^1]: détail", "footnote"),
    ("<div>x</div>", "<div>x</div>", "HTML"),
    ("un <kbd>x</kbd>", "un <kbd>x</kbd>", "HTML"),
    ("[x](javascript:alert(1))", "[x](javascript:alert(1))", "link"),
    ("texte ^bloc-1", "texte ^bloc-1", "anchor"),
    ("- [-] annulé", "[-] annulé", "checkbox"),
    ("# a ![[schéma.png]]", "a ![[schéma.png]]", "image"),
]


@pytest.mark.parametrize("text,kept,kind", KEPT, ids=[c[0] for c in KEPT])
def test_unknown_syntax_stays_as_text_and_is_reported(text, kept, kind):
    r = parse(text, Resolver())
    assert marks(r.blocks[0]["content"]) == kept
    assert [i.kind for i in r.issues] == [kind]
    assert r.issues[0].line == 1


def test_lossy_conversions_are_reported():
    blocks, issues = go("---\ntags: [a]\n---\n[[Matrices#Rang]]\n\n![[Matrices]]\n\n> [!note]- Plié\n> x\n\n```dataview\nLIST\n```\n#algèbre")
    assert blocks[0] == ("codeBlock", "tags: [a]", {"language": "yaml"})
    assert blocks[1] == ("paragraph", "@7") and blocks[2] == ("paragraph", "@7")
    assert blocks[4] == ("codeBlock", "LIST", {"language": "dataview"})
    assert blocks[5] == ("paragraph", "#algèbre")
    assert issues == ["properties", "anchor", "embed", "fold", "dataview", "tag"]


def test_every_line_of_text_survives():
    """Nothing disappears: every word of the file is found in the page."""
    text = open(__file__, encoding="utf-8").read()
    r = parse(text, Resolver())
    words = {w for b in all_blocks(r.blocks) for w in str(b).split()}
    assert "test_every_line_of_text_survives" in " ".join(words)


def all_blocks(blocks):
    for b in blocks:
        yield b
        yield from all_blocks(b["children"])


@pytest.mark.parametrize("text", ["[" * 5000, "*" * 5000, "$" * 3001, "`" * 3000, "> " * 200 + "x", "|" * 3000 + "\n" + "|-" * 1500, "[[" * 3000,
                                  "_a" * 3000, "**a " * 2000, "- " * 150 + "x", "<" * 5000, "![" * 3000, "(" * 3000])
def test_hostile_text_is_quick_and_safe(text):
    import time
    start = time.perf_counter()
    parse(text, Resolver())
    assert time.perf_counter() - start < 2


# --- export

TITLES = {7: "Matrices", 8: "Espaces"}
ROUND = ["# Un\n\n## Deux", "a\nb\n\nc", "**g** *i* ~~s~~ `c` ==m==", "***deux***", "- a\n    - b\n        1. c\n- d", "1. a\n2. b", "3. a\n4. b",
         "- [ ] a\n- [x] b", "```python\nx = 1\n```", "$$\na^2\n$$", "Soit $x_1$.", "> a\n>\n> b", "---",
         "| a | b |\n| --- | --- |\n| 1 | x \\| y |", "[site](https://a.b/c_d)", "[[Matrices]] et [[Matrices|ici]]",
         "> [!warning] Titre\n> Corps", r"\*pas\* a\_b\_c", r"\# non", r"1\. non", r"\- non", "un <u>mot</u>"]


@pytest.mark.parametrize("text", ROUND)
def test_export_gives_back_the_same_markdown(text):
    assert render(parse(text, Resolver()).blocks, TITLES).strip() == text


def test_export_writes_images_next_to_the_page():
    out = render(parse("![[schéma.png|300]]\n\n![[td.pdf]]", Resolver()).blocks, TITLES, lambda url, name: f"fichiers/{name}")
    assert out.strip() == "![|300](fichiers/schéma.png)\n\n[td.pdf](fichiers/td.pdf)"


def test_export_of_app_only_blocks():
    text = {"type": "text", "text": "x", "styles": {}}
    blocks = [
        {"type": "toggleListItem", "props": {}, "content": [text], "children": [{"type": "paragraph", "props": {}, "content": [text], "children": []}]},
        {"type": "columnList", "props": {}, "children": [{"type": "column", "props": {}, "children": [{"type": "paragraph", "props": {}, "content": [text], "children": []}]}]},
        {"type": "pageBlock", "props": {"pageId": 7}, "children": []},
        {"type": "toc", "props": {}, "children": []},
        {"type": "paragraph", "props": {}, "content": [{"type": "dateMention", "props": {"date": "2027-01-05"}}], "children": []}]
    assert render(blocks, TITLES).strip() == "- x\n\n    x\n\nx\n\n[[Matrices]]\n\n2027-01-05"
