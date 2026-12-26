"""Splitting into passages, language, search words."""
from server.modules.library import text


def body(n, start=0):
    return "\n".join(" ".join(f"mot{start + i + j}" for j in range(10)) + "." for i in range(0, n, 10))


def test_passages_cover_the_page_without_overlap_and_stay_short():
    page = body(1000)
    parts = text.split(page, [])
    assert " ".join(page[a:b] for a, b, _ in parts).split() == page.split()
    assert all(len(page[a:b].split()) <= 400 for a, b, _ in parts) and len(parts) > 2


def test_one_endless_line_is_cut_too():
    page = " ".join(f"mot{i}" for i in range(1000))
    parts = text.split(page, [])
    assert max(len(page[a:b].split()) for a, b, _ in parts) <= 400
    assert " ".join(page[a:b] for a, b, _ in parts).split() == page.split()


def test_a_heading_starts_a_passage_and_names_it():
    first, second = "Rang\n" + body(100), "Noyau\n" + body(100, 500)
    page = first + "\n" + second
    parts = text.split(page, [(0, "Rang"), (len(first) + 1, "Noyau")])
    assert [(page[a:b][:5].strip(), h) for a, b, h in parts] == [("Rang", "Rang"), ("Noyau", "Noyau")]


def test_small_slide_is_one_passage():
    assert text.split("Titre\nUn mot\nAutre\nFin", [(0, "Titre"), (13, "Autre")]) == [(0, 22, "Titre")]


def test_empty_page_has_no_passage():
    assert text.split("  \n ", []) == []


def test_section_joins_outline_and_heading():
    assert text.section("Chapitre 1", "Rang") == "Chapitre 1 > Rang"
    assert text.section("Rang", "rang") == "Rang" and text.section(None, None) == ""


def test_language():
    assert text.language("Qu'est-ce qu'une base d'un espace vectoriel ?") == "fr"
    assert text.language("What is a basis of a vector space?") == "en"
    assert text.language("matrice 3x3 inversée") == "fr"
    assert text.language("42") is None


def test_fold_keeps_positions():
    s = "Éléments À revoir\nﬁn"
    assert len(text.fold(s)) == len(s) and text.fold(s).startswith("elements a revoir")


def test_terms_drop_small_words_and_plurals():
    assert text.terms("Quelles sont les valeurs propres d'une matrice ?") == ["valeur", "propre", "matri"]
    assert text.terms("What are the eigenvalues of A?") == ["eigenvalu"]
    assert text.terms("one-to-one quizzes and matrices") == ["one to one", "quiz", "matri"]
    assert text.has("one to one", text.plain("a one-to-one map")) and not text.has("rang", text.plain("orange"))
    assert text.terms("le la les") == ["le", "la", "les"]  # only small words: keep them


def test_match_expression_is_always_valid(tmp_path):
    import sqlite3
    db = sqlite3.connect(":memory:")
    db.execute("CREATE VIRTUAL TABLE f USING fts5(t)")
    for q in ['"', "a AND", "NEAR(", "x* OR -y", "col:val", "'; DROP TABLE f; --", "(((", "^a + b", "é\0à"]:
        if words := text.terms(q):
            for expression in filter(None, (text.match(words), text.pairs(words))):
                db.execute("SELECT * FROM f WHERE f MATCH ?", (expression,)).fetchall()
