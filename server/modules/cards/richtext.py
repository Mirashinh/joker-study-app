"""Strict cleaning of a field's HTML before opening it in the page's editor.

The result is rewritten tag by tag: only what is on the list still exists. A field containing
anything else is left alone; it is edited as code, so nothing is lost."""
import html
import re
from html.parser import HTMLParser

PLAIN = {"b", "strong", "i", "em", "u", "s", "sub", "sup", "p", "div", "ul", "ol", "li", "code", "pre", "blockquote",
         "h1", "h2", "h3", "h4", "span"}
VOID = {"br", "hr", "img"}
IMAGE = {"src", "alt", "width", "height"}
LOCAL = re.compile(r"(?![a-zA-Z][a-zA-Z0-9+.-]*:|/)[^\x00-\x1f\\]+")


class _Writer(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out: list[str] = []
        self.open: list[str] = []
        self.ok = True

    def handle_starttag(self, tag, attrs):
        if tag == "img":
            kept = dict(attrs)
            if set(kept) - IMAGE or not LOCAL.fullmatch(kept.get("src") or ""):
                self.ok = False
                return
            text = "".join(f' {k}="{html.escape(v or "")}"' for k, v in kept.items())
            self.out.append(f"<img{text}>")
        elif attrs or tag not in PLAIN | VOID:
            self.ok = False
        else:
            self.out.append(f"<{tag}>")
            if tag not in VOID:
                self.open.append(tag)

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        if not self.open or self.open.pop() != tag:
            self.ok = False
        else:
            self.out.append(f"</{tag}>")

    def handle_data(self, data):
        self.out.append(html.escape(data, quote=False).replace("\xa0", "&nbsp;"))

    def _refuse(self, *_):
        self.ok = False

    handle_comment = handle_decl = handle_pi = unknown_decl = _refuse


def rich(field: str) -> str | None:
    """Equivalent safe HTML, or None if the field has formatting the editor would lose."""
    w = _Writer()
    w.feed(field)
    w.close()
    return "".join(w.out) if w.ok and not w.open else None


def from_text(text: str) -> str:
    return html.escape(text.strip(), quote=False).replace("\n", "<br>")
