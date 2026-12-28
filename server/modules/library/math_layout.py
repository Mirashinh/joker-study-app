"""Recover common PDF math layouts from glyph and word positions."""

from collections import Counter
from statistics import median

SUPERSCRIPT = str.maketrans("0123456789+-=()", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾")
SUBSCRIPT = str.maketrans("0123456789+-=()", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎")
BRACKETS = {"[": "]", "(": ")", "{": "}"}


def script(box: list[float], base: list[float]) -> dict[int, str] | None:
    """Classify a small glyph immediately following a baseline glyph."""
    height = base[3] - base[1]
    if height <= 0 or box[3] - box[1] > 0.83 * height:
        return None
    if not -0.22 * height <= box[0] - base[2] <= 0.35 * height:
        return None
    if box[3] < base[3] - 0.22 * height:
        return SUPERSCRIPT
    if box[1] > base[1] + 0.34 * height and box[3] > base[3] + 0.12 * height:
        return SUBSCRIPT
    return None


def script_lines(lines: list, sizes: list[Counter]) -> tuple[list, list[Counter]]:
    """Attach positioned scripts that the PDF text stream put in a different word or line."""
    output, output_sizes = [], []
    base = None
    last_was_script = False
    for line, counts in zip(lines, sizes):
        start = True
        for text, box, glued in line:
            operator = None
            if base and all(ord(c) in SUPERSCRIPT for c in text):
                previous_edge = output[-1][-1][1][2] if last_was_script else base[2]
                operator = script(box, [base[0], base[1], previous_edge, base[3]])
            if operator:
                output[-1].append((text.translate(operator), box, True))
                last_was_script = True
                start = False
                continue

            if start:
                height = base[3] - base[1] if base else 0
                same_baseline = base and abs(box[3] - base[3]) < height * 0.18
                nearby = base and 0 <= box[0] - output[-1][-1][1][2] <= height * 4
                if last_was_script and same_baseline and nearby:
                    output_sizes[-1] = output_sizes[-1] + counts
                else:
                    output.append([])
                    output_sizes.append(counts)
                start = False
            output[-1].append((text, box, glued))
            base = box if text[-1:].isalnum() or text.endswith((")", "]")) else None
            last_was_script = False
    return output, output_sizes


def matrix_lines(lines: list, sizes: list[Counter]) -> tuple[list, list[Counter]]:
    """Put tall, matched brackets around aligned rows in geometric order."""
    words = [(line, word) for line, group in enumerate(lines) for word in group]
    output, output_sizes, previous_line = [], [], -1
    i = 0
    while i < len(words):
        line, opening = words[i]
        closing = BRACKETS.get(opening[0])
        rows = None
        if closing:
            for end in range(i + 5, min(i + 130, len(words))):
                if words[end][1][0] == closing:
                    rows = _matrix(opening, words[end][1], [w for _, w in words[i + 1:end]])
                    if rows:
                        break
        if rows:
            if line == previous_line:
                output[-1].extend(rows[0])
                output_sizes[-1] = Counter()
                rows = rows[1:]
            output.extend(rows)
            output_sizes.extend(Counter() for _ in rows)
            previous_line = words[end][0]
            i = end + 1
        else:
            if line != previous_line:
                output.append([])
                output_sizes.append(sizes[line])
            output[-1].append(opening)
            previous_line = line
            i += 1
    return output, output_sizes


def _matrix(opening, closing, cells: list) -> list | None:
    left, right = opening[1], closing[1]
    heights = [word[1][3] - word[1][1] for word in cells]
    height = median(heights)
    if not height or min(left[3] - left[1], right[3] - right[1]) < 1.7 * height:
        return None
    if abs(left[1] - right[1]) > height or abs(left[3] - right[3]) > height:
        return None

    def center(box: list[int]) -> float:
        return (box[1] + box[3]) / 2

    rows, centers = [], []
    for word in sorted(cells, key=lambda w: center(w[1])):
        x0, y0, x1, y1 = word[1]
        if not (left[2] - height / 3 <= x0 < x1 <= right[0] + height / 3
                and left[1] - height / 3 <= y0 < y1 <= left[3] + height / 3):
            return None
        y = center(word[1])
        if not centers or y - centers[-1] > height * 0.6:
            rows.append([])
            centers.append(y)
        rows[-1].append(word)
    if len(rows) < 2 or len(rows[0]) < 2 or any(len(row) != len(rows[0]) for row in rows):
        return None
    for row in rows:
        row.sort(key=lambda w: w[1][0])
        if any(abs(word[1][0] - ref[1][0]) > height * 0.8 for word, ref in zip(row, rows[0])):
            return None
    rows = [[(text, box, False) for text, box, _ in row] for row in rows]
    rows[0].insert(0, opening)
    rows[-1].append(closing)
    return rows
