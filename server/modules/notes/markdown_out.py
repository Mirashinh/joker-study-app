"""Editor blocks to Markdown readable by Obsidian."""
import re
from collections.abc import Callable
from urllib.parse import quote

from .blocks import inline_text
from .markdown_in import CALLOUTS

FENCED = re.compile(r"`{3,}")
NAMES = {icon: name for name, (icon, _) in CALLOUTS.items()}
LISTS = {"bulletListItem", "numberedListItem", "checkListItem", "toggleListItem"}
INDENT = "    "


def render(blocks: list[dict], titles: dict[int, str], file: Callable[[str, str], str] = lambda url, name: url) -> str:
    return Writer(titles, file).blocks(blocks) + "\n"


def escape(text: str) -> str:
    text = re.sub(r"([\\`*$])", r"\\\1", text)
    text = re.sub(r"(?<!\w)_|_(?!\w)|(?<=\w)_(?=\w)", r"\\_", text)
    text = re.sub(r"~~|==", lambda m: "\\" + m[0][0] + "\\" + m[0][1], text)
    text = re.sub(r"\[(?=[^\[\]]*\]\()", r"\\[", text)
    text = re.sub(r"<(?=[a-zA-Z/!])", r"\\<", text)
    return re.sub(r"(?m)^(\s*)(#{1,6}(?=\s)|[-+](?=\s)|>|\d+(?=[.)]\s)|(?:-{3,}|={3,})$)",
                  lambda m: m[1] + (m[2] + "\\" if m[2][0].isdigit() else "\\" + m[2]), text)


class Writer:
    def __init__(self, titles: dict[int, str], file: Callable[[str, str], str]):
        self.titles, self.file = titles, file

    def blocks(self, blocks: list[dict]) -> str:
        parts: list[str] = []
        previous, number = "", 0
        for b in blocks:
            kind = b["type"]
            number = (number + 1 if previous == kind else (b.get("props") or {}).get("start") or 1) if kind == "numberedListItem" else 0
            text = self.block(b, number)
            if text is None:
                continue
            tight = kind in LISTS and previous in LISTS
            parts.append(("\n" if tight else "\n\n") if parts else "")
            parts.append(text)
            previous = kind
        return "".join(parts)

    def block(self, b: dict, number: int) -> str | None:
        kind, props, children = b["type"], b.get("props") or {}, b.get("children") or []
        content = b.get("content")
        if kind in LISTS:
            mark = {"numberedListItem": f"{number}. ", "checkListItem": "- [x] " if props.get("checked") else "- [ ] "}.get(kind, "- ")
            text = mark + self.inline(content).replace("\n", "\n" + INDENT)
            if children:
                gap = "\n" if children[0]["type"] in LISTS else "\n\n"
                text += gap + indented(self.blocks(children), INDENT)
            return text
        if kind in ("quote", "callout"):
            head = self.inline(content)
            if kind == "callout":
                head = f"[!{NAMES.get(props.get('icon'), 'note')}] {head}".rstrip().replace("\n", " ")
            body = self.blocks(children)
            joint = "\n" if kind == "callout" else "\n\n"
            return indented(head + (joint + body if body else ""), "> ", True)
        text = self.leaf(kind, props, content)
        if not children:
            return text
        below = self.blocks(children)
        return f"{text}\n\n{below}" if text else below

    def leaf(self, kind: str, props: dict, content) -> str | None:
        if kind == "heading":
            return "#" * props.get("level", 1) + " " + self.inline(content).replace("\n", " ")
        if kind == "codeBlock":
            code = inline_text(content)
            mark = "`" * max([3, *[len(m) + 1 for m in FENCED.findall(code)]])
            language = props.get("language", "")
            return f"{mark}{'' if language == 'text' else language}\n{code}\n{mark}"
        if kind == "equation":
            return f"$$\n{inline_text(content)}\n$$"
        if kind == "divider":
            return "---"
        if kind == "table":
            return self.table(content)
        if kind in ("image", "video", "audio", "file"):
            if not props.get("url"):
                return None
            path = re.sub(r"[\s()<>]", lambda m: quote(m[0]), self.file(props["url"], props.get("name") or "fichier"))
            if kind == "file":
                return f"[{props.get('name') or props.get('caption') or 'fichier'}]({path})"
            size = f"|{props['previewWidth']}" if props.get("previewWidth") else ""
            return f"![{props.get('caption') or ''}{size}]({path})"
        if kind in ("pageBlock", "databaseBlock"):
            return self.page(props.get("pageId") or props.get("databaseId"), "")
        if kind in ("toc", "columnList", "column"):
            return None
        return self.inline(content)

    def page(self, page_id, label: str) -> str:
        title = self.titles.get(page_id)
        if title is None:
            return label or "(deleted page)"
        return f"[[{title}|{label}]]" if label else f"[[{title or 'Sans titre'}]]"

    def table(self, content: dict) -> str:
        rows = [[self.inline(c.get("content", []) if isinstance(c, dict) else c).replace("\n", "<br>").replace("|", "\\|")
                 for c in r["cells"]] for r in content.get("rows", [])]
        return grid(rows)

    def inline(self, content) -> str:
        if isinstance(content, str):
            return escape(content)
        out = ""
        for c in content or []:
            kind = c["type"]
            if kind == "text":
                out += self.styled(c)
            elif kind == "link":
                href = c["href"].replace(" ", "%20")
                text = self.inline(c["content"])
                out += href if inline_text(c["content"]) == c["href"] and "://" in href else f"[{text}]({href})"
            elif kind == "pageLink":
                out += self.page(c["props"].get("pageId"), c["props"].get("label") or "")
            elif kind == "inlineEquation":
                out += f"${inline_text(c.get('content'))}$"
            elif kind == "dateMention":
                out += c["props"].get("date", "")
        return out

    @staticmethod
    def styled(c: dict) -> str:
        text, s = c["text"], c.get("styles") or {}
        if s.get("code"):
            mark = "``" if "`" in text else "`"
            body = f"{mark}{text}{mark}"
        else:
            body = escape(text)
        # Marks must touch a word: spaces at the edges move outside.
        core = body.strip()
        if not core or not s:
            return body
        left, right = body[:len(body) - len(body.lstrip())], body[len(body.rstrip()):]
        for on, before, after in ((s.get("italic"), "*", "*"), (s.get("bold"), "**", "**"), (s.get("strike"), "~~", "~~"),
                                  (s.get("backgroundColor", "default") != "default", "==", "=="), (s.get("underline"), "<u>", "</u>")):
            if on:
                core = f"{before}{core}{after}"
        return left + core + right


def grid(rows: list[list[str]]) -> str:
    size = max((len(r) for r in rows), default=0)
    lines = ["| " + " | ".join(r + [""] * (size - len(r))) + " |" for r in rows]
    return "\n".join([*lines[:1], "| " + " | ".join(["---"] * size) + " |", *lines[1:]])


def indented(text: str, mark: str, always: bool = False) -> str:
    return "\n".join((mark + line).rstrip() if always else mark + line if line else "" for line in text.split("\n"))
