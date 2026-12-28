"""Read a PDF: text and word positions, headings, OCR of pages without usable text.

Positions are in ten-thousandths of the page as displayed, origin at the top left."""
import ctypes
import io
import logging
import re
import threading
import unicodedata
import zlib
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pypdfium2 as pdfium
import pypdfium2.raw as raw

from . import math_layout

LOCK = threading.Lock()  # PDFium accepts one call at a time. Never take ctx.lock inside.
UNIT = 10_000
DOUBT = 0.6              # mean OCR confidence below which the page is flagged
log = logging.getLogger(__name__)


class Unreadable(Exception):
    """Readable message, to be shown as is."""


# --- text cleaning

LIGATURES = {"ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st"}
ACCENTS = {"´": "\u0301", "`": "\u0300", "ˆ": "\u0302", "¨": "\u0308", "¸": "\u0327", "˜": "\u0303"}
# MathTime fonts used by many textbooks: the PDF does not say which sign is drawn. TeX codes, collected by hand.
SYMBOLS = {
    "MT2SY": {"\0": "−", "\x01": "·", "\x02": "×", "\x03": "∗", "\x14": "≤", "\x15": "≥", "\x18": "∼", "\x19": "≈", "¤": "≠",
              "D": "=", "C": "+", "f": "{", "g": "}", "!": "→", "j": "|", "7": "↦"},
    "MT2MI": {".": "(", "/": ")", ";": ",", ":": ".", "=": "/", "Œ": "[", "\x8d": "]",
              **{chr(11 + i): c for i, c in enumerate("αβ\rδεζηθικλμνξπρστυφχ") if c != "\r"}},
    "MT2EX": {**dict.fromkeys("\0\x10\x12", "("), **dict.fromkeys("\x01\x11\x13", ")"), "2": "[", "3": "]", "\x02": "[", "\x03": "]", "\x14": "[", "\x15": "]", "8": "{", "9": "}",
              "\x1a": "{", "\x1b": "}", **dict.fromkeys("4567:;<=>ˇˆ", "")},
}
SUSPECT = set("".join(k for table in SYMBOLS.values() for k in table))


def symbol(char: str, font: str) -> str:
    return SYMBOLS.get(font.split("+")[-1][:5], {}).get(char, char)


def clean(word: str) -> str:
    word = "".join(LIGATURES.get(c, c) for c in word)
    word = re.sub(r"([´`ˆ¨¸˜])([^\W\d_])", lambda m: c if len(c := unicodedata.normalize(
        "NFC", m[2] + ACCENTS[m[1]])) == 1 else m[0], word)
    return unicodedata.normalize("NFC", "".join(c for c in word if ord(c) >= 32 and not 127 <= ord(c) < 160))


def needs_ocr(text: str) -> bool:
    """Page with almost no text, or whose letters make no sense."""
    marks = [c for c in text if not c.isspace()]
    if len(marks) < 40:
        return True
    odd = sum(c == "\ufffd" or unicodedata.category(c) in ("Co", "Cc", "Cn") for c in marks)
    if odd / len(marks) > 0.15:
        return True
    words = re.findall(r"[a-z]{4,}", text.lower())
    return len(words) >= 20 and sum(not re.search("[aeiouy]", w) for w in words) / len(words) > 0.3


# --- page read

@dataclass
class Page:
    text: str
    words: np.ndarray                    # one row per word: start, end, x0, y0, x1, y1
    ocr: bool = False
    confidence: float | None = None      # only after OCR
    heads: list[tuple[int, str]] = field(default_factory=list)

    def dump(self) -> bytes:
        return zlib.compress(self.words.astype(np.int32).tobytes())

    @classmethod
    def load(cls, text: str, blob: bytes, ocr: int, confidence: float | None) -> "Page":
        return cls(text, np.frombuffer(zlib.decompress(blob), np.int32).reshape(-1, 6), bool(ocr), confidence)

    @property
    def doubtful(self) -> bool:
        return self.confidence is not None and self.confidence < DOUBT

    def rects(self, start: int, end: int) -> list[list[float]]:
        """Rectangles (0 to 1) of a piece of text, one per line."""
        out: list[list[float]] = []
        last = -1
        for s, e, x0, y0, x1, y1 in self.words[(self.words[:, 0] < end) & (self.words[:, 1] > start)].tolist():
            if y1 - y0 <= 3 * (x1 - x0) or e - s < 3:  # horizontal word: cut in proportion to the letters
                width = x1 - x0
                x0, x1 = x0 + width * max(0, start - s) / (e - s), x1 - width * max(0, e - end) / (e - s)
            box = out[-1] if out else None
            if box and "\n" not in self.text[last:s] and x0 >= box[0]:
                box[:] = [box[0], min(box[1], y0), max(box[2], x1), max(box[3], y1)]
            else:
                out.append([x0, y0, x1, y1])
            last = e
        return [[round(v / UNIT, 4) for v in box] for box in out]

    def lines(self) -> list[dict]:
        """Placed lines and words, to lay selectable text over the page."""
        out, last = [], None
        for s, e, *box in self.words.tolist():
            word = {"s": s, "t": self.text[s:e], "b": [v / UNIT for v in box]}
            if last is None or "\n" in self.text[last:s]:
                out.append([])
            out[-1].append(word)
            last = e
        return [{"words": words} for words in out]


def tighten(line: list) -> list:
    """"T H E O R E M 1 4" becomes "THEOREM 14"."""
    out, i = [], 0

    def run(at, test):
        end = at
        while end < len(line) and len(line[end][0]) == 1 and test(line[end][0]):
            end += 1
        return end
    while i < len(line):
        end = run(i, lambda c: c.isalpha() and c.isupper())
        if end - i < 5:
            out.append(line[i])
            i += 1
            continue
        for a, b in ((i, end), (end, run(end, str.isdigit))):
            if a < b:
                boxes = [w[1] for w in line[a:b]]
                out.append(("".join(w[0] for w in line[a:b]), [f(v) for f, v in zip((min, min, max, max), zip(*boxes))], line[a][2]))
            i = b
    return out


def assemble(lines: list[list[tuple[str, list[int], bool]]]) -> tuple[str, np.ndarray]:
    """Text and word table. A word is (text, rectangle, continues the previous word)."""
    parts, rows, at = [], [], 0
    for i, line in enumerate(lines):
        for j, (word, box, glued) in enumerate(line):
            sep = "" if glued or not rows else "\n" if j == 0 and i else " "
            at += len(sep)
            parts.append(sep + word)
            rows.append([at, at + len(word), *box])
            at += len(word)
    return "".join(parts), np.array(rows, np.int32).reshape(-1, 6)


# --- document

class Document:
    """An open PDF. Each call takes LOCK for one page, no longer."""

    def __init__(self, path: Path):
        with path.open("rb") as f:
            if b"%PDF-" not in f.read(1024):
                raise Unreadable("This file is not a PDF.")
        with LOCK:
            try:
                self._doc = pdfium.PdfDocument(path)
                self.pages = len(self._doc)
            except pdfium.PdfiumError as e:
                if e.err_code == raw.FPDF_ERR_PASSWORD:
                    raise Unreadable("This PDF is protected by a password. Save a copy without a "
                                     "password, then import it.") from e
                raise Unreadable("This PDF is damaged: it cannot be opened.") from e
            if not self.pages:
                self._doc.close()
                raise Unreadable("This PDF is damaged: it has no pages.")

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def close(self):
        with LOCK:
            self._doc.close()

    def outline(self) -> list[dict]:
        out = []
        with LOCK:
            for mark in self._doc.get_toc():
                dest = mark.get_dest()
                page = dest.get_index() if dest else None
                if page is not None and (title := " ".join(clean(mark.get_title()).split())):
                    out.append({"title": title, "page": page + 1, "level": mark.level})
        return out

    def render(self, number: int, width: float | None = None, dpi: float = 200):
        with LOCK:
            page = self._doc[number - 1]
            w, h = page.get_size()
            scale = width / w if width else min(dpi / 72, 3000 / max(w, h))
            return page.render(scale=scale).to_pil().convert("RGB")

    def cover(self, width: int = 320) -> bytes:
        out = io.BytesIO()
        self.render(1, width).save(out, "JPEG", quality=82)
        return out.getvalue()

    def read(self, number: int, ocr: bool = True) -> Page:
        """Read a page. An OCR failure is flagged by zero confidence, without stopping the reading."""
        page = self._native(number)
        if not ocr or not needs_ocr(page.text):
            return page
        try:
            found = recognize(self.render(number))
        except Exception:
            log.exception("OCR failed, page %s", number)
            return Page(page.text, page.words, confidence=0.0, heads=page.heads)
        letters = lambda p: sum(c.isalnum() for c in p.text)  # noqa: E731
        garbled = len(page.text) >= 40
        return found if letters(found) > (0 if garbled else 1.5 * letters(page)) else page

    def _native(self, number: int) -> Page:
        with LOCK:
            page = self._doc[number - 1]
            size, place = page.get_size(), self._placer(page)
            text = page.get_textpage()
            upright = page.get_rotation() == 0
            lines, sizes = self._words(text, place, scripts=upright)
        if upright:
            lines, sizes = math_layout.script_lines(lines, sizes)
            lines, sizes = math_layout.matrix_lines(lines, sizes)
        lines = [tighten(line) if size else line for line, size in zip(lines, sizes)]
        body, words = assemble(lines)
        return Page(body, words, heads=self._heads(lines, sizes, size[1]))

    @staticmethod
    def _placer(page):
        """From PDF coordinates to those of the displayed page (rotation and crop included)."""
        x, y = ctypes.c_int(), ctypes.c_int()

        def at(px, py):
            raw.FPDF_PageToDevice(page, 0, 0, UNIT * 10, UNIT * 10, 0, px, py, x, y)
            return x.value / 10, y.value / 10
        (ox, oy), (ax, ay), (bx, by) = at(0, 0), at(1000, 0), at(0, 1000)
        ax, ay, bx, by = (ax - ox) / 1000, (ay - oy) / 1000, (bx - ox) / 1000, (by - oy) / 1000

        def place(r) -> list[float]:
            xs = [ox + ax * px + bx * py for px in (r.left, r.right) for py in (r.top, r.bottom)]
            ys = [oy + ay * px + by * py for px in (r.left, r.right) for py in (r.top, r.bottom)]
            return [min(xs), min(ys), max(xs), max(ys)]
        return place

    @staticmethod
    def _words(text, place, scripts=False):
        """Follow PDFium's characters; it inserts spaces and line breaks itself."""
        lines, sizes = [[]], [Counter()]
        word, box, glued = "", None, False
        base = previous = script = None
        rect, name, flags = raw.FS_RECTF(), ctypes.create_string_buffer(128), ctypes.c_int()

        def close(next_glued=False):
            nonlocal word, box, glued
            done = clean(word)
            if done and box:
                fit = [round(min(max(v, 0), UNIT)) for v in box]
                lines[-1].append((done, fit, glued))
                glued = next_glued
            word, box = "", None

        for i in range(text.count_chars()):
            c = chr(raw.FPDFText_GetUnicode(text, i))
            if c in SUSPECT:
                raw.FPDFText_GetFontInfo(text, i, name, 128, flags)
                c = symbol(c, name.value.decode(errors="replace"))
                if not c:
                    continue
            if c.isspace() or c in "\ufffe\x02":
                base = previous = script = None
            if c in "\ufffe\x02":  # word split at the end of a line: the rest is joined to it
                close(True)
                lines.append([])
                sizes.append(Counter())
            elif c in "\r\n":
                close()
                if lines[-1]:
                    lines.append([])
                    sizes.append(Counter())
            elif c.isspace():
                close()
            else:
                if raw.FPDFText_GetLooseCharBox(text, i, rect) and rect.right != rect.left:
                    b = place(rect)
                    if scripts and ord(c) in math_layout.SUPERSCRIPT and base is not None:
                        if not script or previous is None or abs(b[3] - previous[3]) > (base[3] - base[1]) * 0.15:
                            script = math_layout.script(b, base)
                        if script:
                            c = c.translate(script)
                    if not script or ord(c) not in script.values():
                        base, script = (b if c.isalnum() or c in ")]" else None), None
                    previous = b
                    box = b if box is None else [min(box[0], b[0]), min(box[1], b[1]), max(box[2], b[2]), max(box[3], b[3])]
                    if c.isalnum():
                        sizes[-1][round((rect.top - rect.bottom) * 2) / 2] += 1
                word += c
        close()
        return lines, sizes

    @staticmethod
    def _heads(lines, sizes, height) -> list[tuple[int, str]]:
        """Headings: short lines, made of words, clearly larger than the page's body text."""
        total = sum(sizes, Counter())
        if not total:
            return []
        body = total.most_common(1)[0][0]
        heads, at, before = [], 0, False
        for i, (line, size) in enumerate(zip(lines, sizes)):
            start = at + (1 if at and line and not line[0][2] else 0)
            text = " ".join(w for w, _, _ in line)
            for j, (w, _, glued) in enumerate(line):
                at += len(w) + (0 if glued or not at else 1)
            letters = sum(c.isalpha() for c in text)
            large = bool(size) and size.most_common(1)[0][0] >= 1.15 * body
            is_head = large and len(line) <= 14 and letters >= 3 and letters >= 0.6 * len(text.replace(" ", ""))
            if is_head and before and heads:
                heads[-1] = (heads[-1][0], f"{heads[-1][1]} {text}"[:160])
            elif is_head:
                heads.append((start, text[:160]))
            before = is_head
        return heads


def recognize(image) -> Page:
    """Apple's OCR, offline. Vision gives one rectangle per line: words are placed in proportion."""
    from ocrmac import ocrmac
    found = ocrmac.text_from_image(image, language_preference=["fr-FR", "en-US"])
    lines, weight, total = [], 0, 0.0
    for text, confidence, (x, y, w, h) in found:
        line = []
        for m in re.finditer(r"\S+", text):
            a, b = x + w * m.start() / len(text), x + w * m.end() / len(text)
            box = [round(min(max(v, 0), 1) * UNIT) for v in (a, 1 - y - h, b, 1 - y)]
            if word := clean(m[0]):
                line.append((word, box, False))
        if line:
            lines.append(line)
            weight += len(text)
            total += confidence * len(text)
    text, words = assemble(lines)
    return Page(text, words, ocr=True, confidence=round(total / weight, 3) if weight else None)
