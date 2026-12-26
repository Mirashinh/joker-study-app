"""The measuring script, on a fake model and fake documents."""
import json

from server.modules.library import measure


def test_report_and_blind_answers(tmp_path, ollama, make_pdf):
    pdfs = tmp_path / "pdf"
    pdfs.mkdir()
    (pdfs / "cours.pdf").write_bytes(make_pdf([["Le rang d'une matrice est une dimension."], ["Le noyau est un sous-espace."]]))
    questions = tmp_path / "q.json"
    questions.write_text(json.dumps([
        {"id": 1, "kind": "factual", "question": "C'est quoi le rang d'une matrice ?", "expected": [{"file": "cours", "page": 1}]},
        {"id": 2, "kind": "factual", "question": "C'est quoi le noyau ?", "expected": [{"file": "cours", "page": 1}]},
        {"id": 3, "kind": "none", "question": "Qui a gagné la coupe du monde 2018 ?", "expected": []}]))
    ollama.answer = "Une dimension [P1] [P9]."
    out = tmp_path / "out"
    report = measure.run(pdfs, questions, out, ollama_url=ollama.url)
    r = report["qwen2:7b"]
    assert r["hit_at_8"] == 0.5 and r["valid_citations"] == 0.5 and r["correct_refusals"] == 1
    assert r["first_token_s"] >= 0
    blind = (out / "answers-to-grade.md").read_text()
    assert "qwen" not in blind and "Une dimension" in blind
    assert set(json.loads((out / "key.json").read_text())["1"].values()) == {"qwen2:7b"}
