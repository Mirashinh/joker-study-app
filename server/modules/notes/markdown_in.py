"""Markdown (GitHub and Obsidian) to editor blocks.

Rule: what has no equivalent stays written as is in the page, and appears in the report."""
import re
from dataclasses import dataclass, field
from pathlib import PurePosixPath
from typing import Protocol
from urllib.parse import unquote
from uuid import uuid4

MAX_DEPTH = 40
IMAGES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg"}
MEDIA = {**dict.fromkeys(IMAGES, "image"), **dict.fromkeys((".mp4", ".webm", ".mov"), "video"),
         **dict.fromkeys((".mp3", ".m4a", ".wav", ".ogg"), "audio")}
GENERATED = {"dataview", "dataviewjs", "tasks", "mermaid", "base", "query", "chart", "button"}

# Obsidian callout types: editor icon and colour.
CALLOUTS = {
    "note": ("✏️", "blue"), "abstract": ("📋", "blue"), "info": ("ℹ️", "blue"), "todo": ("☑️", "blue"), "tip": ("💡", "green"),
    "success": ("✅", "green"), "question": ("❓", "yellow"), "warning": ("⚠️", "orange"), "failure": ("❌", "red"),
    "danger": ("🔥", "red"), "bug": ("🐛", "red"), "example": ("🧪", "purple"), "quote": ("💬", "gray"),
}
SAME = {"summary": "abstract", "tldr": "abstract", "hint": "tip", "important": "tip", "check": "success", "done": "success",
        "help": "question", "faq": "question", "caution": "warning", "attention": "warning", "fail": "failure", "missing": "failure",
        "error": "danger", "cite": "quote"}

FENCE = re.compile(r"(`{3,}|~{3,})\s*([^`]*)$")
HEADING = re.compile(r"(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$")
RULE = re.compile(r"([-*_])(?:[ \t]*\1){2,}[ \t]*$")
ITEM = re.compile(r"([-*+]|\d{1,9}[.)])([ \t]+|$)")
CHECK = re.compile(r"\[(.)\]\s+")
CALLOUT = re.compile(r"\[!([^\]|]+)(?:\|[^\]]*)?\]([+-]?)[ \t]*(.*)$")
DELIMITER = re.compile(r"\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$")
WIDTH = re.compile(r"(\d{1,4})(?:x\d{1,4})?$")
SCHEME = re.compile(r"[a-z][a-z0-9+.-]*:", re.I)
SAFE = re.compile(r"(https?|mailto|tel|obsidian|zotero):", re.I)

WIKI = re.compile(r"(!?)\[\[([^\[\]\n]+)\]\]")
TARGET = re.compile(r"""\(\s*(<[^<>\n]*>|(?:[^\s()\\]|\\.|\((?:[^\s()\\]|\\.)*\))*)(?:\s+("[^"\n]*"|'[^'\n]*'))?\s*\)""")
MATH = re.compile(r"\$(?![\s$])((?:\\.|[^$\\])+)(?<!\s)\$(?!\d)")
URL = re.compile(r"https?://[^\s<>]+")
AUTOLINK = re.compile(r"<((?:https?://|mailto:)[^\s<>]+)>")
BREAK = re.compile(r"<br\s*/?>", re.I)
UNDERLINE = re.compile(r"<u>(.*?)</u>", re.I | re.S)
TAG = re.compile(r"</?[a-zA-Z][^<>]*>|<!--")
FOOTNOTE = re.compile(r"\[\^[^\]\s]+\]")
COMMENT = re.compile(r"%%.*?(?:%%|$)", re.S)
HASHTAG = re.compile(r"#([^\W\d][\w/-]*)")
ANCHOR = re.compile(r"(?:^|\s)\^[A-Za-z0-9-]+\s*$")
SPECIAL = re.compile(r"[\\`*_~=$!\[<h%#\n]")
STYLES = {"*": {1: ("italic",), 2: ("bold",), 3: ("bold", "italic")}, "~": {2: ("strike",)}, "=": {2: ("mark",)}}
STYLES["_"] = STYLES["*"]


class Resolver(Protocol):
    def page(self, target: str) -> int | None: ...
    def file(self, target: str) -> dict | None: ...


@dataclass
class Issue:
    kind: str
    line: int
    text: str


@dataclass
class Parsed:
    blocks: list[dict] = field(default_factory=list)
    issues: list[Issue] = field(default_factory=list)


Line = tuple[int, str]


def block(type: str, content=None, children: list | None = None, **props) -> dict:
    b = {"id": str(uuid4()), "type": type, "props": props, "children": children or []}
    if content is not None:
        b["content"] = content
    return b


def plain(text: str, styles: dict | None = None) -> dict:
    return {"type": "text", "text": text, "styles": styles or {}}


def width(line: str) -> int:
    """Column of the first character, a tab counting as 4."""
    n = 0
    for c in line:
        if c == " ":
            n += 1
        elif c == "\t":
            n += 4 - n % 4
        else:
            break
    return n


def cut(line: str, columns: int) -> str:
    """Remove up to `columns` columns of indentation."""
    n = i = 0
    while i < len(line) and n < columns and line[i] in " \t":
        n += 1 if line[i] == " " else 4 - n % 4
        i += 1
    return " " * max(0, n - columns) + line[i:]


def cells(line: str) -> list[str]:
    line = line.strip()
    line = line[1:] if line.startswith("|") else line
    parts = re.split(r"(?<!\\)\|", line)
    if len(parts) > 1 and not parts[-1].strip():
        parts.pop()
    return [p.strip().replace("\\|", "|") for p in parts]


def parse(text: str, resolver: Resolver) -> Parsed:
    return Parser(resolver).run(text)


class Parser:
    def __init__(self, resolver: Resolver):
        self.resolver = resolver
        self.out = Parsed()
        self.tags: dict[str, int] = {}

    def run(self, text: str) -> Parsed:
        text = text.removeprefix("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
        lines: list[Line] = list(enumerate(text.split("\n"), 1))
        if lines[0][1].rstrip() == "---":
            end = next((i for i in range(1, len(lines)) if lines[i][1].rstrip() in ("---", "...")), None)
            if end:
                raw = "\n".join(t for _, t in lines[1:end])
                if raw.strip():
                    self.out.blocks.append(block("codeBlock", [plain(raw)], language="yaml"))
                    self.issue("properties", 1, raw)
                lines = lines[end + 1:]
        self.out.blocks += self.blocks(lines, 0)
        if self.tags:
            self.issue("tag", min(self.tags.values()), " ".join(self.tags))
        return self.out

    def issue(self, kind: str, line: int, text: str):
        self.out.issues.append(Issue(kind, line, text.strip()[:200]))

    # --- blocks

    def starts_block(self, text: str, following: str | None) -> bool:
        """True if this line ends the current paragraph."""
        t = text.strip()
        if width(text) > 3:
            return False
        item = ITEM.match(t)
        return bool(HEADING.match(t) or FENCE.match(t) or RULE.match(t) or t.startswith((">", "$$"))
                    or (item and item[2] and (not item[1][0].isdigit() or item[1][:-1] == "1"))
                    or self.is_table(text, following))

    @staticmethod
    def is_table(text: str, following: str | None) -> bool:
        return bool("|" in text and following is not None and "-" in following and "|" in following
                    and DELIMITER.match(following.strip()))

    def blocks(self, lines: list[Line], depth: int) -> list[dict]:
        out: list[dict] = []
        if depth > MAX_DEPTH:
            text = "\n".join(t for _, t in lines)
            return [block("paragraph", [plain(text)])] if text.strip() else out
        i, count = 0, len(lines)
        while i < count:
            n, raw = lines[i]
            t = raw.strip()
            after = lines[i + 1][1] if i + 1 < count else None
            if not t:
                i += 1
            elif width(raw) > 3:
                i = self.indented(lines, i, out)
            elif m := FENCE.match(t):
                i = self.fence(lines, i, m, out)
            elif t.startswith("$$"):
                i = self.math(lines, i, out)
            elif m := HEADING.match(t):
                out.append(block("heading", self.only_inline(m[2] or "", n), level=len(m[1])))
                i += 1
            elif RULE.match(t):
                out.append(block("divider"))
                i += 1
            elif t.startswith(">"):
                i = self.quote(lines, i, depth, out)
            elif ITEM.match(t):
                i = self.item(lines, i, depth, out)
            elif self.is_table(raw, after):
                i = self.table(lines, i, out)
            else:
                i = self.paragraph(lines, i, out)
        return out

    def indented(self, lines: list[Line], i: int, out: list) -> int:
        code = []
        while i < len(lines) and (not lines[i][1].strip() or width(lines[i][1]) > 3):
            code.append(cut(lines[i][1], 4))
            i += 1
        out.append(block("codeBlock", [plain("\n".join(code).rstrip())], language="text"))
        return i

    def fence(self, lines: list[Line], i: int, m: re.Match, out: list) -> int:
        n, raw = lines[i]
        mark, indent, code = m[1], width(raw), []
        i += 1
        while i < len(lines):
            t = lines[i][1].strip()
            if t.startswith(mark) and not t.strip(mark[0]):
                i += 1
                break
            code.append(cut(lines[i][1], indent))
            i += 1
        language = (m[2].split() or ["text"])[0].strip("{}.").lower() or "text"
        if language in GENERATED:
            self.issue(language, n, "\n".join(code))
        out.append(block("codeBlock", [plain("\n".join(code))] if code else [], language=language))
        return i

    def math(self, lines: list[Line], i: int, out: list) -> int:
        n, raw = lines[i]
        rest = raw.strip()[2:]
        if (end := rest.find("$$")) >= 0:
            if rest[end + 2:].strip():  # text follows the formula: it stays in the paragraph
                return self.paragraph(lines, i, out)
            source = rest[:end]
            i += 1
        else:
            parts = [rest]
            i += 1
            closed = False
            while i < len(lines) and not closed:
                before, found, _ = lines[i][1].partition("$$")
                parts.append(before)
                closed = bool(found)
                i += 1
            source = "\n".join(parts)
            if not closed:
                self.issue("unclosed equation", n, source)
        source = source.strip()
        out.append(block("equation", [plain(source)] if source else []))
        return i

    def quote(self, lines: list[Line], i: int, depth: int, out: list) -> int:
        inner: list[Line] = []
        first = lines[i][0]
        while i < len(lines):
            n, raw = lines[i]
            t = raw.lstrip()
            if t.startswith(">") and width(raw) <= 3:
                inner.append((n, t[1:].removeprefix(" ")))
            elif t and inner[-1][1].strip() and not self.starts_block(raw, None):
                inner.append((n, raw))
            else:
                break
            i += 1
        m = CALLOUT.match(inner[0][1].strip())
        if not m:
            body = self.blocks(inner, depth + 1)
            content = body.pop(0) if body and body[0]["type"] == "paragraph" else None
            out.append(block("quote", content["content"] if content else [], (content["children"] if content else []) + body))
            return i
        name = m[1].strip().lower()
        kind = SAME.get(name, name)
        if kind not in CALLOUTS:
            self.issue("unknown callout type", first, inner[0][1])
        icon, color = CALLOUTS.get(kind, ("📌", "gray"))
        if m[2]:
            self.issue("fold", first, inner[0][1])
        body = self.blocks(inner[1:], depth + 1)
        if m[3].strip():
            content = self.only_inline(m[3], first)
        elif body and body[0]["type"] == "paragraph":
            content = body.pop(0)["content"]
        else:
            content = [plain(m[1].strip().capitalize())]
        out.append(block("callout", content, body, icon=icon, backgroundColor=color))
        return i

    def item(self, lines: list[Line], i: int, depth: int, out: list) -> int:
        n, raw = lines[i]
        indent, t = width(raw), raw.strip()
        m = ITEM.match(t)
        assert m
        rest = t[m.end():]
        inside = indent + len(m[1]) + (len(m[2].expandtabs(4)) if m[2] and len(m[2]) <= 4 else 1)
        inner: list[Line] = []
        base = inside
        i += 1
        while i < len(lines):
            number, line = lines[i]
            if not line.strip():
                follow = next((x for _, x in lines[i + 1:] if x.strip()), None)
                if follow is None or not self.belongs(follow, indent, inside):
                    break
                inner.append((number, ""))
            elif self.belongs(line, indent, inside):
                if not inner:
                    base = min(inside, width(line))
                inner.append((number, cut(line, base)))
            elif (inner[-1][1].strip() if inner else rest) and not self.starts_block(line, None) and not ITEM.match(line.strip()):
                inner.append((number, line.strip()))
            else:
                break
            i += 1
        kind, props = "bulletListItem", {}
        if m[1][0].isdigit():
            kind = "numberedListItem"
            fresh = not out or out[-1]["type"] != kind
            if fresh and int(m[1][:-1]) != 1:
                props["start"] = int(m[1][:-1])
        elif box := CHECK.match(rest):
            if box[1] in " xX":
                kind, props, rest = "checkListItem", {"checked": box[1] != " "}, rest[box.end():]
            else:
                self.issue("checkbox", n, t)
        body = self.blocks([(n, rest), *inner] if rest.strip() else inner, depth + 1)
        content, children = [], body
        if rest.strip() and body and body[0]["type"] == "paragraph":
            content, children = body[0]["content"], body[0]["children"] + body[1:]
        out.append(block(kind, content, children, **props))
        return i

    @staticmethod
    def belongs(line: str, indent: int, inside: int) -> bool:
        w = width(line)
        return w >= inside or (w > indent and bool(ITEM.match(line.strip())))

    def table(self, lines: list[Line], i: int, out: list) -> int:
        rows = [(lines[i][0], cells(lines[i][1]))]
        i += 2
        while i < len(lines) and lines[i][1].strip() and "|" in lines[i][1] and not self.starts_block(lines[i][1], None):
            rows.append((lines[i][0], cells(lines[i][1])))
            i += 1
        size = max(len(r) for _, r in rows)
        out.append(block("table", {"type": "tableContent", "headerRows": 1, "rows": [
            {"cells": [{"type": "tableCell", "props": {}, "content": self.only_inline(c, n)} for c in r + [""] * (size - len(r))]}
            for n, r in rows]}))
        return i

    def paragraph(self, lines: list[Line], i: int, out: list) -> int:
        n = lines[i][0]
        text = [lines[i][1].strip()]
        i += 1
        while i < len(lines) and lines[i][1].strip():
            t = lines[i][1].strip()
            if re.fullmatch(r"=+|-+", t):  # underlined heading
                out.append(block("heading", self.only_inline("\n".join(text), n), level=1 if t[0] == "=" else 2))
                return i + 1
            if self.starts_block(lines[i][1], lines[i + 1][1] if i + 1 < len(lines) else None):
                break
            text.append(t)
            i += 1
        whole = "\n".join(text)
        if ANCHOR.search(whole):
            self.issue("anchor", n + len(text) - 1, whole)
        # An image in the middle of a text becomes a separate block.
        part: list[dict] = []
        for c in [*self.inline(whole, n, {}, True), None]:
            if c is None or c["type"] == "_block":
                if part := trimmed(part):
                    out.append(block("paragraph", part))
                part = []
                if c:
                    out.append(c["block"])
            else:
                part.append(c)
        return i

    # --- text

    def only_inline(self, text: str, line: int) -> list[dict]:
        return trimmed(self.inline(text, line, {}, False))

    def inline(self, text: str, line: int, styles: dict, images: bool, depth: int = 0) -> list[dict]:
        out: list[dict] = []
        held: list[str] = []
        closed: set = set()      # marks never closed further on: no need to look for them again
        said: set[str] = set()

        def flush():
            if held:
                out.append(plain("".join(held), dict(styles)))
                held.clear()

        def add(*content: dict):
            flush()
            out.extend(content)

        def report(kind: str, what: str, once: bool = False):
            if not once or kind not in said:
                said.add(kind)
                self.issue(kind, line + text.count("\n", 0, i), text if once else what)

        i, size = 0, len(text)
        while i < size:
            m = SPECIAL.search(text, i)
            if not m:
                held.append(text[i:])
                break
            held.append(text[i:m.start()])
            i = m.start()
            c = text[i]
            if c == "\n":
                held.append("\n")
                i += 1
            elif c == "\\":
                if i + 1 < size and not text[i + 1].isalnum() and not text[i + 1].isspace():
                    held.append(text[i + 1])
                    i += 2
                else:
                    held.append(c)
                    i += 1
            elif c == "`":
                run = len(text) - i - len(text[i:].lstrip("`")) if text[i:i + 2] == "``" else 1
                end = -1 if ("`", run) in closed else find_run(text, "`", run, i + run)
                if end < 0:
                    closed.add(("`", run))
                    held.append("`" * run)
                    i += run
                else:
                    code = text[i + run:end]
                    if len(code) > 2 and code[0] == code[-1] == " " and code.strip():
                        code = code[1:-1]
                    add(plain(code, {**{k: v for k, v in styles.items()}, "code": True}))
                    i = end + run
            elif c in "*_~=":
                i = self.emphasis(text, i, line, styles, images, depth, closed, held, add)
            elif c == "$":
                if m := MATH.match(text, i):
                    add({"type": "inlineEquation", "props": {}, "content": m[1]})
                    i = m.end()
                else:
                    held.append(c)
                    i += 1
            elif (c == "[" or text.startswith("![[", i)) and "]]" not in closed and (m := WIKI.match(text, i)):
                got = self.wiki(m, images, report)
                add(got) if isinstance(got, dict) else held.append(m[0])
                i = m.end()
            elif c == "[" and (m := FOOTNOTE.match(text, i)):
                report("footnote", m[0], once=True)
                held.append(m[0])
                i = m.end()
            elif c == "[" or text.startswith("![", i):
                i = self.link(text, i, line, styles, images, closed, held, add, report)
            elif c == "<":
                if m := AUTOLINK.match(text, i):
                    add({"type": "link", "href": m[1], "content": [plain(m[1].removeprefix("mailto:"), dict(styles))]})
                elif m := BREAK.match(text, i):
                    held.append("\n")
                elif (m := UNDERLINE.match(text, i)) and depth < MAX_DEPTH:
                    add(*self.inline(m[1], line + text.count("\n", 0, i), {**styles, "underline": True}, images, depth + 1))
                elif m := TAG.match(text, i):
                    report("HTML", m[0], once=True)
                    held.append(m[0])
                else:
                    held.append(c)
                    i += 1
                    continue
                i = m.end()
            elif c == "h" and (i == 0 or not text[i - 1].isalnum()) and (m := URL.match(text, i)):
                url = m[0].rstrip(".,;:!?'\"*_~")
                while url.endswith(")") and url.count(")") > url.count("("):
                    url = url[:-1]
                add({"type": "link", "href": url, "content": [plain(url, dict(styles))]})
                i += len(url)
            elif c == "%" and (m := COMMENT.match(text, i)):
                report("comment", m[0])
                held.append(m[0])
                i = m.end()
            elif c == "#" and (i == 0 or text[i - 1].isspace()) and (m := HASHTAG.match(text, i)):
                self.tags.setdefault(m[0], line + text.count("\n", 0, i))
                held.append(m[0])
                i = m.end()
            else:
                held.append(c)
                i += 1
        flush()
        return merged(out)

    def emphasis(self, text, i, line, styles, images, depth, closed, held, add) -> int:
        c = text[i]
        run = 1
        while i + run < len(text) and text[i + run] == c:
            run += 1
        known = STYLES[c]
        opens = (i + run < len(text) and not text[i + run].isspace()
                 and not (c == "_" and i and text[i - 1].isalnum()) and depth < MAX_DEPTH)
        if opens and run <= max(known):
            for n in [run, *[k for k in known if k < run]]:
                if n not in known or (c, n) in closed:
                    continue
                end = find_close(text, c, n, i + n)
                if end < 0:
                    closed.add((c, n))
                    continue
                more = {"backgroundColor": "yellow"} if known[n] == ("mark",) else dict.fromkeys(known[n], True)
                add(*self.inline(text[i + n:end], line + text.count("\n", 0, i), {**styles, **more}, images, depth + 1))
                return end + n
        held.append(c * run)
        return i + run

    def wiki(self, m: re.Match, images: bool, report) -> dict | None:
        embed, (target, _, label) = m[1], m[2].partition("|")
        name, _, anchor = target.strip().partition("#")
        label = label.strip()
        if embed and (f := self.resolver.file(name)):
            return self.media(m[0], f, label, images, report)
        page = self.resolver.page(name) if name else None
        if page is not None:
            if embed:
                report("embed", m[0])
            elif anchor:
                report("anchor", m[0])
            return {"type": "pageLink", "props": {"pageId": page, "label": label}}
        if not embed and (f := self.resolver.file(name)):
            return {"type": "link", "href": f["url"], "content": [plain(label or f["name"])]}
        report("anchor" if not name else "file" if embed else "link", m[0])
        return None

    def link(self, text, i, line, styles, images, closed, held, add, report) -> int:
        embed = text[i] == "!"
        start = i + embed + 1
        end = -1
        if "](" not in closed and text.find("](", start) < 0:
            closed.add("](")
        if "](" not in closed:
            level = 1
            for j in range(start, min(len(text), start + 2000)):
                if text[j] == "\\":
                    continue
                level += (text[j] == "[") - (text[j] == "]")
                if not level:
                    end = j
                    break
        m = TARGET.match(text, end + 1) if end >= 0 else None
        if not m:
            held.append(text[i:start])
            return start
        raw, label = text[i:m.end()], text[start:end]
        href = re.sub(r"\\(.)", r"\1", m[1].strip("<>"))
        got = None
        if SCHEME.match(href):
            if embed and re.match(r"https?:|data:image/(png|jpe?g|gif|webp);", href, re.I):
                if href.lower().startswith("http"):
                    report("online image", raw)
                got = self.media(raw, {"url": href, "name": ""}, label, images, report)
                if not got:
                    held.append(raw)
                    return m.end()
            elif not embed and SAFE.match(href):
                got = {"type": "link", "href": href}
        elif href and not href.startswith("#"):
            name, _, anchor = unquote(href).partition("#")
            f, page = self.resolver.file(name), None if embed else self.resolver.page(name)
            if embed and f:
                got = self.media(raw, f, label, images, report)
                if not got:
                    held.append(raw)
                    return m.end()
            elif page is not None:
                if anchor:
                    report("anchor", raw)
                got = {"type": "pageLink", "props": {"pageId": page, "label": label}}
            elif f:
                got = {"type": "link", "href": f["url"]}
        if not got:
            report("file" if embed else "link", raw)
            held.append(raw)
            return m.end()
        if got["type"] == "link":
            if "![" in label:
                report("image", raw)
            inner = self.inline(label, line, styles, False, MAX_DEPTH) if "![" not in label else [plain(label, dict(styles))]
            got["content"] = [x for x in inner if x["type"] == "text"] or [plain(href, dict(styles))]
        add(got)
        return m.end()

    def media(self, raw: str, f: dict, label: str, images: bool, report) -> dict | None:
        """Image, video, audio or file block. Impossible in a heading or a cell: the text stays."""
        if not images:
            report("image", raw)
            return None
        caption, _, size = label.rpartition("|")
        m = WIDTH.fullmatch(size)
        kind = MEDIA.get(PurePosixPath(unquote(f["url"])).suffix.lower(), "file" if f["name"] else "image")
        props = {"url": f["url"], "name": f["name"], "caption": caption if m else label}
        if m and kind in ("image", "video"):
            props["previewWidth"] = int(m[1])
        return {"type": "_block", "block": block(kind, **props)}


def find_run(text: str, c: str, size: int, start: int) -> int:
    """Position of the next run of exactly `size` characters `c`."""
    for m in re.compile(re.escape(c) + "+").finditer(text, start):
        if len(m[0]) == size:
            return m.start()
    return -1


def find_close(text: str, c: str, size: int, start: int) -> int:
    for m in re.compile(rf"\\.|`[^`]*`|{re.escape(c)}+", re.S).finditer(text, start):
        run = len(m[0])
        if m[0][0] != c or m.start() == start or text[m.start() - 1].isspace():
            continue
        if c == "_" and m.end() < len(text) and text[m.end()].isalnum():
            continue
        if run == size or run > size and (size > 1 or run == 3):
            return m.end() - size
    return -1


def merged(content: list[dict]) -> list[dict]:
    """Join neighbouring pieces of text that share the same style."""
    out: list[dict] = []
    for c in content:
        if c["type"] == "text" and out and out[-1]["type"] == "text" and out[-1]["styles"] == c["styles"]:
            out[-1]["text"] += c["text"]
        elif c["type"] != "text" or c["text"]:
            out.append(c)
    return out


def trimmed(content: list[dict]) -> list[dict]:
    content = merged(content)
    if content and content[0]["type"] == "text":
        content[0]["text"] = content[0]["text"].lstrip()
    if content and content[-1]["type"] == "text":
        content[-1]["text"] = content[-1]["text"].rstrip()
    return [c for c in content if c["type"] != "text" or c["text"]]
