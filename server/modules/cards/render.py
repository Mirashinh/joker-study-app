"""Front and back of a card. The resulting HTML is not safe: it is only shown in the isolated iframe."""
import html
import re
from urllib.parse import quote

from anki.collection import Collection
from anki.sound import AV_REF_RE, SoundOrVideoTag

TYPED = re.compile(r"\[\[type:(.+?)]]")
VIDEO = (".mp4", ".webm", ".mov", ".m4v", ".ogv", ".mpg", ".mpeg", ".avi", ".mkv")


def _players(text: str, tags: list) -> str:
    def player(m: re.Match) -> str:
        tag = tags[int(m[3])] if int(m[3]) < len(tags) else None
        if not isinstance(tag, SoundOrVideoTag):
            return ""
        media = "video" if tag.filename.lower().endswith(VIDEO) else "audio"
        return f'<{media} controls preload="none" src="{quote(tag.filename)}"></{media}>'
    return AV_REF_RE.sub(player, text)


def _expected(col: Collection, card, spec: str) -> tuple[str, bool] | None:
    """Answer expected by a "type in" field, and whether accents matter."""
    *filters, name = spec.split(":")
    note = card.note()
    if name not in note:
        return None
    value = note[name]
    if "cloze" in filters:
        value = col.extract_cloze_for_typing(value, card.ord + 1)
    return value, "nc" not in filters


def render(col: Collection, card, typed: str = "") -> dict:
    out = card.render_output(reload=True)
    question = _players(out.question_text, out.question_av_tags)
    answer = _players(out.answer_text, out.answer_av_tags)
    asks = bool(TYPED.search(question))

    def compare(m: re.Match) -> str:
        want = _expected(col, card, html.unescape(m[1]))
        return col.compare_answer(want[0], typed, want[1]) if want else ""
    return {
        "question": TYPED.sub('<input id="typeans" autocomplete="off" autocapitalize="off" spellcheck="false">', question),
        "answer": TYPED.sub(compare, answer),
        "css": out.css, "ord": card.ord, "typed": asks,
    }
