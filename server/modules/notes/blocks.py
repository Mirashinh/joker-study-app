"""Read the blocks saved by the editor (BlockNote JSON), without changing anything."""
import re
from collections.abc import Iterator

PAGE_BLOCKS = {"pageBlock": "pageId", "databaseBlock": "databaseId"}
HREF = re.compile(r"#/notes/(\d+)")


def walk(blocks: list) -> Iterator[dict]:
    """Every block, nested ones included, in reading order. No recursion: a note can be very deep."""
    stack = list(reversed(blocks))
    while stack:
        b = stack.pop()
        yield b
        stack.extend(reversed(b.get("children") or []))


def runs(content) -> Iterator[list | str]:
    """Runs of inline content in a block: one per block, or one per table cell."""
    if isinstance(content, (list, str)):
        yield content
    elif isinstance(content, dict):
        for row in content.get("rows", []):
            for cell in row.get("cells", []):
                yield cell.get("content", []) if isinstance(cell, dict) else cell


def inline_text(content, titles: dict[int, str] | None = None) -> str:
    if isinstance(content, str):
        return content
    out = []
    for c in content or []:
        kind = c.get("type") if isinstance(c, dict) else None
        if kind is None:
            out.append(str(c))
        elif kind == "text":
            out.append(c.get("text", ""))
        elif kind == "pageLink":
            props = c.get("props", {})
            out.append(props.get("label") or (titles or {}).get(props.get("pageId"), ""))
        elif kind == "dateMention":
            out.append(c.get("props", {}).get("date", ""))
        else:
            out.append(inline_text(c.get("content")))
    return "".join(out)


def text(blocks: list, titles: dict[int, str] | None = None) -> str:
    lines = []
    for b in walk(blocks):
        cells = [t for run in runs(b.get("content")) if (t := inline_text(run, titles).strip())]
        caption = b.get("props", {}).get("caption") or b.get("props", {}).get("name")
        if isinstance(caption, str) and caption:
            cells.append(caption)
        if cells:
            lines.append(" | ".join(cells))
    return "\n".join(lines)


def linked_pages(blocks: list) -> set[int]:
    found = set()

    def inline(content):
        for c in content if isinstance(content, list) else []:
            if not isinstance(c, dict):
                continue
            if c.get("type") == "pageLink":
                found.add(c.get("props", {}).get("pageId"))
            elif c.get("type") == "link" and (m := HREF.search(c.get("href", ""))):
                found.add(int(m[1]))
    for b in walk(blocks):
        if key := PAGE_BLOCKS.get(b.get("type", "")):
            found.add(b.get("props", {}).get(key))
        for run in runs(b.get("content")):
            inline(run)
    return {p for p in found if isinstance(p, int) and p > 0}


def relink(blocks: list, new_ids: dict[int, int]) -> None:
    """Replace links to copied pages with links to their copy. Modifies `blocks`."""
    def swap(props: dict, key: str):
        props[key] = new_ids.get(props.get(key), props.get(key))
    for b in walk(blocks):
        if key := PAGE_BLOCKS.get(b.get("type", "")):
            swap(b.setdefault("props", {}), key)
        for run in runs(b.get("content")):
            for c in run if isinstance(run, list) else []:
                if isinstance(c, dict) and c.get("type") == "pageLink":
                    swap(c.setdefault("props", {}), "pageId")
                elif isinstance(c, dict) and c.get("type") == "link":
                    c["href"] = HREF.sub(lambda m: f"#/notes/{new_ids.get(int(m[1]), m[1])}", c.get("href", ""))


def problem(blocks) -> str | None:
    """Minimal shape check: what the editor could not reopen is not saved."""
    if not isinstance(blocks, list):
        return "The content must be a list of blocks."
    stack = list(blocks)
    while stack:
        b = stack.pop()
        if not isinstance(b, dict) or not isinstance(b.get("type"), str):
            return "A block has no type."
        children = b.get("children") or []
        if not isinstance(children, list):
            return "Nested blocks must be a list."
        stack.extend(children)
    return None
