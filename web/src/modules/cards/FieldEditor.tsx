import { type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { ErrorLine } from "./parts";
import { mediaUrl, uploadImage } from "./data";

const MEDIA = "/api/cards/media/";
const KEEP = new Set(["B", "STRONG", "I", "EM", "U", "S", "SUB", "SUP", "P", "DIV", "UL", "OL", "LI", "CODE", "PRE", "BLOCKQUOTE", "H1", "H2", "H3", "H4", "BR", "HR"]);

/** Server HTML (already cleaned, see richtext.py) to the page: images get their full address. */
function toPage(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("img").forEach((img) => img.setAttribute("src", mediaUrl(decode(img.getAttribute("src") ?? ""))));
  return doc.body.innerHTML;
}
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** Back to Anki's HTML: styles added by the browser while editing are removed, the text stays. */
function toField(root: HTMLElement): string {
  const copy = root.cloneNode(true) as HTMLElement;
  for (const el of [...copy.querySelectorAll("*")]) {
    if (el instanceof HTMLImageElement) {
      const url = new URL(el.getAttribute("src") ?? "", location.origin);
      const src = url.pathname;
      if (url.origin !== location.origin || !src.startsWith(MEDIA)) { el.remove(); continue; }
      const size = ["width", "height", "alt"].map((n) => [n, el.getAttribute(n)] as const);
      for (const a of [...el.attributes]) el.removeAttribute(a.name);
      el.setAttribute("src", decode(src.slice(MEDIA.length)));
      for (const [n, v] of size) if (v) el.setAttribute(n, v);
    } else if (!KEEP.has(el.tagName)) el.replaceWith(...el.childNodes);
    else for (const a of [...el.attributes]) el.removeAttribute(a.name);
  }
  const html = copy.innerHTML;
  return html === "<br>" || html === "<div><br></div>" ? "" : html;
}

export interface FieldValue { html: string; rich: string | null }

/**
 * A note field. Without `rich`, it holds formatting from elsewhere: it is edited as code, so nothing is lost.
 * `version` changes when the value is replaced from outside (new card).
 */
export function FieldEditor({ label, value, version, cloze, autoFocus, onChange }: {
  label: string; value: FieldValue; version: number; cloze?: boolean; autoFocus?: boolean; onChange: (v: FieldValue) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const code = useRef<HTMLTextAreaElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const rich = value.rich !== null;
  const first = useRef(value);
  first.current = value;

  // content is only set on opening: React must not rewrite what is being typed
  useEffect(() => {
    if (rich && box.current) box.current.innerHTML = toPage(first.current.rich!);
    if (autoFocus) (box.current ?? code.current)?.focus();
  }, [version, rich, autoFocus]);

  const changed = () => { const html = toField(box.current!); onChange({ html, rich: html }); };
  const command = (name: string, arg?: string) => {
    box.current!.focus();
    document.execCommand("styleWithCSS", false, "false");
    document.execCommand(name, false, arg);
    changed();
  };
  const addImages = async (files: File[]) => {
    setError(null);
    for (const file of files) {
      try {
        const name = await uploadImage(file);
        if (rich) {
          const img = document.createElement("img");
          img.src = mediaUrl(name);
          command("insertHTML", img.outerHTML);
        } else onChange({ html: `${first.current.html}<img src="${name.replaceAll('"', "&quot;")}">`, rich: null });
      } catch (e) {
        setError((e as Error).message);
      }
    }
  };
  const paste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
    if (!files.length && !rich) return;
    e.preventDefault();
    if (files.length) void addImages(files);
    else command("insertText", e.clipboardData.getData("text/plain"));
  };
  const drop = (e: DragEvent) => {
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    void addImages(files);
  };
  const hole = (same: boolean) => {
    const numbers = [...value.html.matchAll(/\{\{c(\d+)::/g)].map((m) => Number(m[1]));
    const n = Math.max(0, ...numbers) + (same && numbers.length ? 0 : 1);
    if (rich) {
      const text = String(getSelection());
      command("insertText", `{{c${n}::${text}}}`);
      if (!text) { const s = getSelection(); s?.modify("move", "backward", "character"); s?.modify("move", "backward", "character"); }
    } else if (code.current) {
      const { selectionStart: a, selectionEnd: b } = code.current;
      onChange({ html: `${value.html.slice(0, a)}{{c${n}::${value.html.slice(a, b)}}}${value.html.slice(b)}`, rich: null });
    }
  };
  // Tab goes to the next field; Alt+F10 opens the toolbar, where arrows move
  const tools = () => [...bar.current!.querySelectorAll<HTMLElement>("button, input")];
  const walk = (e: KeyboardEvent) => {
    const all = tools(), i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowRight") all[(i + 1) % all.length]?.focus();
    else if (e.key === "ArrowLeft") all.at(i - 1)?.focus();
    else if (e.key === "Escape") (box.current ?? code.current)?.focus();
  };
  const toTools = (e: KeyboardEvent) => { if (e.altKey && e.key === "F10") { e.preventDefault(); tools()[0]?.focus(); } };
  const tool = (title: string, face: ReactNode, run: () => void) => (
    <button type="button" tabIndex={-1} title={title} aria-label={title} onMouseDown={(e) => e.preventDefault()} onClick={run}>{face}</button>
  );

  return (
    <div className="cards-field">
      <div className="cards-fieldhead">
        <span id={`champ-${label}`}>{label}</span>
        <div ref={bar} role="toolbar" aria-label={`Formatting: ${label} (Alt+F10)`} onKeyDown={walk}>
          {rich && <>
            {tool("Bold", <b>B</b>, () => command("bold"))}
            {tool("Italic", <i>I</i>, () => command("italic"))}
            {tool("Underline", <u>U</u>, () => command("underline"))}
            {tool("Subscript", "x₂", () => command("subscript"))}
            {tool("Superscript", "x²", () => command("superscript"))}
            {tool("List", "•", () => command("insertUnorderedList"))}
          </>}
          {cloze && tool("Cloze (Ctrl+Shift+C)", "[…]", () => hole(false))}
          <label title="Add an image"><span className="sr">Add an image</span>▣<input type="file" tabIndex={-1} accept="image/*" onChange={(e) => { void addImages([...e.target.files!]); e.target.value = ""; }} /></label>
          {rich && tool("Edit HTML", "</>", () => onChange({ html: value.html, rich: null }))}
        </div>
      </div>
      {rich
        ? <div ref={box} className="cards-rich" contentEditable suppressContentEditableWarning role="textbox" aria-multiline aria-labelledby={`champ-${label}`}
            onInput={changed} onPaste={paste} onDrop={drop}
            onKeyDown={(e) => { toTools(e); if (cloze && e.ctrlKey && e.shiftKey && e.code === "KeyC") { e.preventDefault(); hole(e.altKey); } }} />
        : <>
          <textarea ref={code} className="cards-code" onKeyDown={toTools} spellCheck={false} aria-labelledby={`champ-${label}`} value={value.html}
            onPaste={paste} onDrop={drop} onChange={(e) => onChange({ html: e.target.value, rich: null })} />
          <p className="muted">This field is edited as HTML, so none of its formatting is lost.</p>
        </>}
      <ErrorLine text={error} />
    </div>
  );
}
