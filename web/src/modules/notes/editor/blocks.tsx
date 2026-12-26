import type { BlockNoteEditor } from "@blocknote/core";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PageIcon } from "../EmojiPicker";
import { usePageRef } from "../store";
import { pageHref, titleOf } from "../types";
import { useHost } from "./context";

const DatabaseView = lazy(() => import("../database/Database").then((m) => ({ default: m.DatabaseView })));

function PageName({ id, label }: { id: number; label?: string }) {
  const page = usePageRef(id);
  if (page === undefined) return <span className="notes-loading">…</span>;
  if (page === null) return <span className="notes-gone">{label || "Deleted page"}</span>;
  return <><PageIcon icon={page.icon} kind={page.kind} /><span>{label || titleOf(page)}</span>{page.trashed && <small> (trash)</small>}</>;
}

function PageAnchor({ id, label, className }: { id: number; label?: string; className: string }) {
  const { openPage } = useHost();
  return (
    <a className={className} href={`#${pageHref(id)}`} contentEditable={false} draggable={false}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        openPage(id);
      }}>
      <PageName id={id} label={label} />
    </a>
  );
}

export const PageLink = ({ id, label }: { id: number; label: string }) => <PageAnchor id={id} label={label} className="notes-link" />;
export const PageBlock = ({ id }: { id: number }) => <PageAnchor id={id} className="notes-pageblock" />;

interface Entry {
  id: string;
  level: number;
  text: string;
}

const plain = (content: unknown): string => Array.isArray(content)
  ? content.map((c: { text?: string; content?: unknown }) => c.text ?? plain(c.content)).join("") : typeof content === "string" ? content : "";

function headings(editor: BlockNoteEditor<any, any, any>): Entry[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const out: Entry[] = [];
  editor.forEachBlock((b) => {
    if (b.type === "heading" && plain(b.content).trim()) out.push({ id: b.id, level: b.props.level as number, text: plain(b.content) });
    return true;
  });
  return out;
}

export function goToBlock(root: Element | null | undefined, id: string) {
  const el = root?.querySelector(`[data-node-type="blockOuter"][data-id="${CSS.escape(id)}"], [data-id="${CSS.escape(id)}"]`);
  if (!el) return false;
  el.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  el.classList.add("notes-flash");
  setTimeout(() => el.classList.remove("notes-flash"), 1600);
  return true;
}

export function TableOfContents({ editor }: { editor: BlockNoteEditor<any, any, any> }) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const [list, setList] = useState<Entry[]>([]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => setList((old) => {
      const now = headings(editor);
      return JSON.stringify(now) === JSON.stringify(old) ? old : now;
    });
    const first = setTimeout(read);
    const stop = editor.onChange(() => {
      clearTimeout(timer);
      timer = setTimeout(read, 300);
    });
    return () => (clearTimeout(first), clearTimeout(timer), stop?.());
  }, [editor]);
  const top = Math.min(...list.map((h) => h.level));
  return (
    <nav className="notes-toc" contentEditable={false} aria-label="Table of contents">
      {list.length ? list.map((h) => (
        <button type="button" key={h.id} style={{ paddingInlineStart: `${(h.level - top) * 1.4 + .5}rem` }} onClick={() => goToBlock(editor.domElement, h.id)}>{h.text}</button>
      )) : <p>Add headings: they will appear here.</p>}
    </nav>
  );
}

const PRIVATE_EVENTS = ["mousedown", "mouseup", "click", "dblclick", "keydown", "keypress", "keyup", "beforeinput", "input", "paste", "copy", "cut", "focusin", "focusout",
  "compositionstart", "compositionupdate", "compositionend", "dragstart", "dragenter", "dragover", "drop", "contextmenu", "touchstart"];

/**
 * Database shown in a page. Its events do not bubble to the editor, which would take them for typing.
 * The portal keeps React's: it listens on its own root, below this barrier.
 */
export function DatabaseBlock({ id, viewId, onView }: { id: number; viewId: string; onView: (viewId: string) => void }) {
  const wall = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<HTMLDivElement | null>(null);
  const page = usePageRef(id);
  useEffect(() => {
    const el = wall.current!;
    const stop = (e: Event) => e.stopPropagation();
    PRIVATE_EVENTS.forEach((name) => el.addEventListener(name, stop));
    return () => PRIVATE_EVENTS.forEach((name) => el.removeEventListener(name, stop));
  }, []);
  return (
    <div className="notes-inlinebase" ref={wall} contentEditable={false}>
      <div ref={setRoom} />
      {room && createPortal(page === null ? <p className="notes-gone">This database was deleted.</p> : (
        <Suspense fallback={<p className="notes-loading">Loading…</p>}><DatabaseView id={id} inline viewId={viewId} onView={onView} /></Suspense>), room)}
    </div>
  );
}
