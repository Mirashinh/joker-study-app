"""Text: passages, language, search words. No data access."""
import re
import unicodedata
from bisect import bisect_right

TARGET, LIMIT, CRUMB = 180, 400, 40  # words per passage: target, maximum, too small to stand alone

FR = set("""le la les un une des du de au aux et ou ni mais donc or car que qui quoi dont ou est sont etait etre ete ai as a ont
avoir ce cet cette ces se sa son ses mon ma mes ton ta tes nous vous ils elles il elle je tu on ne pas plus dans sur sous
par pour avec sans entre vers chez comment pourquoi quand quel quelle quels quelles combien leur leurs lui si y en c d l
j m n s t qu jusqu lorsqu puisqu fait faire peut peux explique expliquer expliquez definis definir donne donner donnez
moi cours document documents page dit dis disent dire veut texte selon auteur parle parler signifie appelle definition""".split())
EN = set("""the a an of and or nor but so to in on at by for from with without into over under is are was were be been being
am do does did have has had i you he she it we they this that these those what which who whom whose why how when where
can could should would will may might must not no my your his her its our their if then than as there here about me us
them explain define give describe tell show does course document documents page say says said text according author mean
means called definition""".split())
SMALL = FR | EN


class _Fold(dict):
    def __missing__(self, code):
        c = unicodedata.normalize("NFD", chr(code))[0].lower()
        self[code] = out = " " if c.isspace() else c if len(c) == 1 else chr(code)
        return out


_FOLD = _Fold()


def fold(s: str) -> str:
    """Lowercase without accents, one character for one: positions stay valid."""
    return s.translate(_FOLD)


def language(s: str) -> str | None:
    words = re.findall(r"[^\W\d_]+", s.lower())
    fr = sum(fold(w) in FR for w in words) + sum(bool(re.search("[éèêàùçôîâœ]", w)) for w in words)
    en = sum(w in EN for w in words)
    return None if fr == en == 0 else "fr" if fr >= en else "en"


# --- passages

def split(page: str, heads: list[tuple[int, str]]) -> list[tuple[int, int, str | None]]:
    """(start, end, heading) of a page's passages. Cuts at headings, then at sentence ends."""
    starts = {at for at, _ in heads}
    pieces = []  # lines, themselves cut if endless
    for line in re.finditer(r"[^\n]+", page):
        words = list(re.finditer(r"\S+", line[0]))
        for i in range(0, len(words), TARGET):
            part = words[i:i + TARGET]
            pieces.append((line.start() + part[0].start(), line.start() + part[-1].end(), len(part)))
    out: list[list[int]] = []  # start, end, number of words
    done = True
    for a, b, n in pieces:
        if done or (a in starts and out[-1][2] >= CRUMB) or out[-1][2] + n > LIMIT:
            out.append([a, b, n])
        else:
            out[-1][1:] = [b, out[-1][2] + n]
        done = out[-1][2] >= TARGET and page[b - 1] in ".:;?!…"
    if len(out) > 1 and out[-1][2] < CRUMB and out[-1][0] not in starts and out[-2][2] + out[-1][2] <= LIMIT:
        out[-2][1:] = [out[-1][1], out[-2][2] + out[-1][2]]
        out.pop()
    at = [h for h, _ in heads]
    return [(a, b, heads[max(i, 0)][1] if (i := bisect_right(at, a) - 1) >= 0 else None) for a, b, _ in out]


def section(chapter: str | None, heading: str | None) -> str:
    parts = [p for p in (chapter, heading) if p]
    if len(parts) == 2 and (fold(parts[1]) in fold(parts[0]) or fold(parts[0]) in fold(parts[1])):
        parts = [max(parts, key=len)]
    return " > ".join(parts)


# --- word search

def stem(word: str) -> str:
    """Remove the plural; the search then matches the start of the word."""
    if len(word) < 5:
        return word
    word = re.sub(r"zzes$", "z", word)
    short = re.sub(r"(?:ices?|ix)$", "i", word)  # matrice, matrices, matrix
    if short != word and len(short) > 4:
        return short
    return re.sub(r"(?:es|s|x|e)$" if len(word) > 7 else r"[sx]$", "", word)


def terms(query: str, limit: int = 24) -> list[str]:
    """Useful words, without accents or plural marks. A compound word ("one-to-one") stays whole."""
    found = re.findall(r"[^\W_]+(?:-[^\W_]+)*", fold(query))
    words = [" ".join(w.split("-")) for w in dict.fromkeys(found)]
    useful = [w for w in words if w not in SMALL and (len(w) > 1 or w.isdigit())]
    return list(dict.fromkeys(w if " " in w else stem(w) for w in useful or words))[:limit]


def match(words: list[str]) -> str:
    """FTS5 expression: each word is quoted, so never read as an operator."""
    return " OR ".join(f'"{w}"*' if len(w) > 3 else f'"{w}"' for w in words)


def pairs(words: list[str]) -> str:
    """FTS5 expression: two words of the question close to each other, like "linearly independent"."""
    return " OR ".join(f'NEAR("{a}"* "{b}"*, 2)' for a, b in zip(words, words[1:]) if min(len(a), len(b)) > 2)


MEANING = re.compile(r"defini|c.est quoi|qu.est.ce qu|quand dit.on|que (signifie|veut dire)|\bwhat (is|are|does)\b|\bdefine\b|"
                     r"\bmean(s|ing)?\b|\bwhen (is|are)\b.*\b(said|called)\b")


def asks_meaning(query: str) -> bool:
    return bool(MEANING.search(fold(query)))


def plain(s: str) -> str:
    """Words separated by one space, to be searched with `has`."""
    return f" {' '.join(re.findall(r'[^\W_]+', fold(s)))} "


def has(word: str, body: str) -> bool:
    return f" {word}" in body if len(word) > 3 else f" {word} " in body
