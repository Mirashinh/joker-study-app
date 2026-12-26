"""Search by words, by meaning, scope, service offered to other modules."""
import time

import numpy as np


def titles(r):
    return [x["title"] for x in r.json()["results"]]


def test_words_find_the_right_page(lib, make_pdf):
    lib.add(make_pdf([["Le rang d'une matrice"], ["Les valeurs propres et vecteurs propres"], ["Autre chose"]]), "a.pdf")
    r = lib.get("/search", params={"q": "quelles sont les VALEURS PROPRES ?"}).json()["results"]
    assert r[0]["page"] == 2 and "valeurs propres" in r[0]["text"]
    assert r[0]["href"].startswith(f"/library/doc/{r[0]['document_id']}/p/2/s/")


def test_accents_are_ignored(lib, make_pdf):
    lib.add(make_pdf([["L'énergie cinétique"]]))
    assert len(titles(lib.get("/search", params={"q": "energie cinetique"}))) == 1


def test_any_text_is_a_safe_query(lib, make_pdf):
    lib.add(make_pdf([["un mot"]]))
    for q in ['"', "a OR", "NEAR(x", "*", "-mot", "text:mot", "'; DROP TABLE documents; --", "()", "\\", "é" * 500]:
        assert lib.get("/search", params={"q": q}).status_code == 200


def test_scope_includes_subfolders_only(lib, make_pdf):
    lib.add(make_pdf([["matrice un"]]), "A/a.pdf")
    lib.add(make_pdf([["matrice deux"]]), "A/B/b.pdf")
    c = lib.add(make_pdf([["matrice trois"]]), "C/c.pdf")
    top = lib.get("/folders").json()[0]["id"]
    assert sorted(titles(lib.get("/search", params={"q": "matrice", "folder": top}))) == ["a", "b"]
    assert titles(lib.get("/search", params={"q": "matrice", "document": c["id"]})) == ["c"]


def test_at_most_eight_passages(lib, make_pdf):
    lib.add(make_pdf([[f"matrice {i}"] for i in range(20)]))
    assert len(titles(lib.get("/search", params={"q": "matrice"}))) == 8


def test_service_for_other_modules(lib, make_pdf):
    d = lib.add(make_pdf([[("Rang", 20), "Le rang est la dimension de l'image.", "Voir la suite."]]))
    call = lib.app.state.call
    hit = call("library.search", "dimension image")[0]
    assert hit["document_id"] == d["id"] and hit["page"] == 1 and hit["section"] == "Rang"
    assert call("library.search", "dimension", scope={"document": d["id"] + 1}) == []
    assert call("library.search", "dimension", scope={"document": d["id"]}, limit=1)


def vectors(lib, n):
    for _ in range(300):
        s = lib.get("/progress").json()["meaning"]
        if s["done"] == n and s["model"]:
            return s
        time.sleep(0.02)
    raise AssertionError(s)


def test_without_model_words_are_enough_then_vectors_complete_later(lib, ollama, make_pdf):
    lib.add(make_pdf([["Le félin dort."], ["La voiture roule."]]))
    assert lib.get("/progress").json()["meaning"] == {"model": None, "done": 0, "total": 2}
    ollama.embedder = "embeddinggemma:latest"
    assert vectors(lib, 2)["model"] == "embeddinggemma:latest"
    r = lib.get("/search", params={"q": "un chat"}).json()["results"]  # no common word
    assert r[0]["page"] == 1


def test_models_are_never_mixed(lib, ollama, cfg, make_pdf):
    ollama.embedder = "embeddinggemma:latest"
    lib.add(make_pdf([["Le félin dort."], ["La voiture roule."]]))
    vectors(lib, 2)
    ollama.embedder = "bge-m3:latest"
    for _ in range(300):
        s = lib.get("/progress").json()["meaning"]
        if s["model"] == "bge-m3:latest" and s["done"] == 2:
            break
        time.sleep(0.02)
    import sqlite3
    db = sqlite3.connect(cfg.data_dir / "modules" / "library" / "library.db")
    rows = db.execute("SELECT model, data FROM vectors").fetchall()
    assert {m for m, _ in rows} == {"bge-m3:latest"} and len(rows) == 2
    assert abs(np.linalg.norm(np.frombuffer(rows[0][1], np.float32)) - 1) < 1e-6


def test_embedding_failure_does_not_break_search(lib, ollama, make_pdf):
    lib.add(make_pdf([["Le félin dort."]]))
    ollama.embedder = "embeddinggemma:latest"
    ollama.vector = lambda t: 1 / 0
    assert len(titles(lib.get("/search", params={"q": "félin"}))) == 1


def test_the_same_passage_in_two_documents_counts_once(lib, make_pdf):
    """A course and its annotated version have nearly the same pages."""
    same = "Le rang d'une matrice est la dimension de son image, donc le nombre de colonnes pivots"
    lib.add(make_pdf([[same]]), "cours.pdf")
    lib.add(make_pdf([[same + " vu"]]), "cours annoté.pdf")
    lib.add(make_pdf([["Le rang d'une matrice se lit aussi sur ses lignes"]]), "autre.pdf")
    assert len(titles(lib.get("/search", params={"q": "rang matrice"}))) == 2


def test_a_question_about_meaning_brings_the_definition_up(lib, make_pdf):
    lib.add(make_pdf([[("Rang", 18), f"Exercice {i} : rang de la matrice, rang de la transposée. " + " ".join(f"mot{i}x{j}" for j in range(6))] for i in range(12)]
                     + [["Définition. Soit une matrice de taille m par n, et ses colonnes. Le rang est la dimension de l'espace engendré."]]))
    r = lib.get("/search", params={"q": "C'est quoi le rang d'une matrice ?"}).json()["results"]
    assert 13 in [x["page"] for x in r]  # thirteenth without this nudge, so absent
