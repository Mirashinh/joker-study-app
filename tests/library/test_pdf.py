"""Reading a PDF: text, positions, headings, OCR."""
import io

import pytest
from PIL import Image, ImageDraw, ImageFont

from server.modules.library import pdf


def read(path, n=1):
    with pdf.Document(path) as doc:
        return doc.read(n)


def test_text_and_word_positions(pdf_file):
    page = read(pdf_file([["Bonjour le monde", "Deuxième ligne"]]))
    assert page.text == "Bonjour le monde\nDeuxième ligne"
    (x0, y0, x1, y1), = page.rects(8, 16)                 # "le monde"
    assert 0.1 < x0 < x1 < 0.4 and 0.05 < y0 < y1 < 0.12  # top left, origin at the top
    assert len(page.rects(0, len(page.text))) == 2        # one rectangle per line


def test_part_of_a_word_is_boxed_in_proportion(pdf_file):
    page = read(pdf_file([["abcdefghij"]]))
    (a, _, b, _), = page.rects(0, 10)
    (c, _, d, _), = page.rects(5, 10)
    assert c == pytest.approx((a + b) / 2, abs=0.002) and d == b


def test_rotated_page_gives_positions_as_displayed(pdf_file):
    page = read(pdf_file([["Titre en haut"]], rotate=90))
    (x0, y0, x1, y1), = page.rects(0, 5)
    assert x0 > 0.9 and y1 - y0 > x1 - x0  # turned a quarter turn: on the right and vertical


def test_words_blob_round_trip(pdf_file):
    page = read(pdf_file([["Un deux trois"]]))
    again = pdf.Page.load(page.text, page.dump(), 0, None)
    assert again.rects(3, 7) == page.rects(3, 7)


def test_headings_are_the_larger_lines(pdf_file):
    page = read(pdf_file([[("Espaces vectoriels", 20), "Un espace vectoriel est un ensemble.", "Il est stable par somme."]]))
    assert page.heads == [(0, "Espaces vectoriels")]


def test_spaced_capitals_become_one_word(pdf_file):
    page = read(pdf_file([["T H E O R E M 1 4 Soit A B C une base"]]))
    assert page.text == "THEOREM 14 Soit A B C une base"
    assert len(page.rects(0, 7)) == 1


def test_outline(pdf_file):
    with pdf.Document(pdf_file([["a"], ["b"]], outline=[("Intro", 1), ("Suite", 2)])) as doc:
        assert doc.outline() == [{"title": "Intro", "page": 1, "level": 0}, {"title": "Suite", "page": 2, "level": 0}]


@pytest.mark.parametrize("data, message", [
    (b"bonjour", "not a PDF"),
    (b"%PDF-1.4\nrien d'utile", "damaged"),
])
def test_unreadable_files_say_why(tmp_path, data, message):
    path = tmp_path / "x.pdf"
    path.write_bytes(data)
    with pytest.raises(pdf.Unreadable, match=message):
        pdf.Document(path)


def test_password_is_reported(pdf_file):
    with pytest.raises(pdf.Unreadable, match="password"):
        pdf.Document(pdf_file([["secret"]], encrypt=True))


@pytest.mark.parametrize("raw, clean", [
    ("ﬁnir l’eﬀort", "finir l’effort"), ("´equation", "équation"), ("e\u0301te\u0301", "été")])
def test_text_is_cleaned(raw, clean):
    assert " ".join(pdf.clean(w) for w in raw.split()) == clean


def test_math_time_symbols_are_restored():
    """Many textbooks encode "=" as "D" in a symbol font without a conversion table."""
    assert pdf.symbol("D", "MT2SYT") == "=" and pdf.symbol("C", "MT2SYT") == "+" and pdf.symbol("\0", "ABCDEF+MT2SYS") == "−"
    assert pdf.symbol(".", "MT2MIT") == "(" and pdf.symbol(";", "MT2MIT") == ","
    assert pdf.symbol("\x15", "MT2MIT") == "λ" and pdf.symbol("\r", "MT2MIT") == "\r"
    assert pdf.symbol("4", "MT2EXA") == ""                 # piece of a bracket, not a digit
    assert pdf.symbol("D", "Times-Roman") == "D"


@pytest.mark.parametrize("text, expected", [
    ("", True), ("12", True),
    ("Une phrase tout à fait normale qui parle de matrices et de vecteurs.", False),
    ("\ue001\ue002\ue003 \ue004\ue005\ue006 " * 10, True),
    ("Wkh txlfn eurzq ira mxpsv ryhu wkh odcb grj dqg vrph pruh zrugv wkdw duh qrw uhdgdeoh dw doo khuh lq wklv " * 2, True)])
def test_when_to_use_ocr(text, expected):
    assert pdf.needs_ocr(text) is expected


@pytest.fixture
def scan(tmp_path):
    """A scanned page: one image, no text."""
    image = Image.new("RGB", (1240, 1754), "white")
    font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 44)
    ImageDraw.Draw(image).text((120, 200), "La matrice identité est inversible.", fill="black", font=font)
    ImageDraw.Draw(image).text((120, 300), "The determinant is not zero.", fill="black", font=font)
    out = io.BytesIO()
    image.save(out, "PDF", resolution=150)
    path = tmp_path / "scan.pdf"
    path.write_bytes(out.getvalue())
    return path


def test_scan_is_read_by_apple_vision(scan):
    pytest.importorskip("ocrmac")
    page = read(scan)
    assert page.ocr and "matrice identité" in page.text and "determinant" in page.text
    assert page.confidence > 0.5
    at = page.text.index("determinant")
    (x0, y0, x1, y1), = page.rects(at, at + 11)
    assert 0.1 < x0 < x1 < 0.6 and 0.15 < y0 < y1 < 0.22


def test_failed_ocr_flags_the_page_and_goes_on(scan, monkeypatch):
    def boom(_): raise RuntimeError("Vision")
    monkeypatch.setattr(pdf, "recognize", boom)
    page = read(scan)
    assert page.text == "" and page.confidence == 0


def test_positioned_matrix_cells_are_read_by_row(pdf_file):
    path = pdf_file([[
        ("[", 42, 95, 700), ("1", 12, 122, 723), ("3", 12, 122, 705),
        ("2", 12, 144, 723), ("4", 12, 144, 705), ("]", 42, 160, 700),
    ]])
    with pdf.Document(path) as doc:
        page = doc.read(1, ocr=False)
    assert page.text == "[ 1 2\n3 4 ]"
    assert [w["t"] for w in page.lines()[1]["words"]] == ["3", "4", "]"]


def test_positioned_power_and_index_are_preserved(pdf_file):
    path = pdf_file([[("x", 18, 60, 720), ("2", 11, 69, 727), ("a", 18, 110, 720), ("1", 11, 120, 715)]])
    with pdf.Document(path) as doc:
        page = doc.read(1, ocr=False)
    assert page.text == "x² a₁"
    assert page.rects(1, 2)
