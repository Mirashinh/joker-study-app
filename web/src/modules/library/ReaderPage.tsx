import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "../../core/api";
import { proposeCards } from "../../core/cards";
import { useData } from "../../core/useData";
import { Button, Notice } from "../../ui";
import { docHref, folderHref } from "./address";
import { chat, type Color, type Doc, editing, type Highlight, jump, progress, type Rect, useRefresh, useSettled } from "./data";
import { type Hit, type Picked, Reader } from "./viewer";

const COLORS: [Color, string][] = [["jaune", "Yellow"], ["rouge", "Red"], ["cyan", "Cyan"], ["vert", "Green"]];
interface Tip { x: number; y: number }
type Said = { kind: "info" | "error" | "ok"; text: string } | null;

export function ReaderPage({ id, page, range }: { id: number; page?: number; range?: [number, number] }) {
  const { data: doc, error, reload } = useData<Doc>(`/library/documents/${id}`);
  useRefresh(reload);
  useSettled(useMemo(() => doc && [doc], [doc]), reload);
  if (doc) return <Open key={id} doc={doc} page={page} range={range} />;
  return error && <div className="page"><Notice kind="error" action={<a href="#/library">Library</a>}>{error}</Notice></div>;
}

function Open({ doc, page, range }: { doc: Doc; page?: number; range?: [number, number] }) {
  const box = useRef<HTMLDivElement>(null);
  const reader = useRef<Reader | null>(null);
  const [ready, setReady] = useState(false);
  const [at, setAt] = useState(page ?? doc.last_page);
  const [scale, setScale] = useState(1);
  const [said, setSaid] = useState<Said>(null);
  const [side, setSide] = useState<"marks" | "outline" | null>(null);
  const [finding, setFinding] = useState(false);
  const [picked, setPicked] = useState<{ parts: Picked[]; tip: Tip } | null>(null);
  const [mark, setMark] = useState<{ mark: Highlight; tip: Tip } | null>(null);
  const marks = useData<Highlight[]>(`/library/documents/${doc.id}/highlights`);
  const reloadMarks = marks.reload;
  const turn = jump.use();
  const start = useRef(page ?? doc.last_page);
  const fail = (e: unknown) => setSaid({ kind: "error", text: (e as Error).message });

  useEffect(() => {
    const r = new Reader(box.current!, doc.id, {
      ready: () => setReady(true), page: setAt, scale: setScale, error: (text) => setSaid({ kind: "error", text }),
      mark: (m, p) => (setPicked(null), setMark({ mark: m, tip: { x: p.x, y: p.y } })),
    });
    reader.current = r;
    return () => {
      reader.current = null;
      setReady(false);
      r.destroy();
    };
  }, [doc.id]);

  // go to the page given by the address, and show the cited passage
  const first = range?.[0], last = range?.[1];
  useEffect(() => {
    const r = reader.current;
    if (!ready || !r) return;
    r.setSpot(null);
    if (page === undefined || first === undefined || last === undefined) return r.goTo(page ?? start.current);
    let live = true;
    api.get<Rect[]>(`/library/documents/${doc.id}/pages/${page}/rects?start=${first}&end=${last}`).then((rects) => {
      if (!live) return;
      r.setSpot({ page, rects });
      r.goTo(page, rects);
    }, () => live && r.goTo(page));
    return () => void (live = false);
  }, [ready, doc.id, page, first, last, turn]);

  // last page read
  const saved = useRef(at);
  saved.current = at;
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => void api.patch(`/library/documents/${doc.id}`, { last_page: at }).catch(() => {}), 700);
    return () => clearTimeout(t);
  }, [ready, at, doc.id]);
  useEffect(() => {
    if (!ready) return;
    return () => void api.patch(`/library/documents/${doc.id}`, { last_page: saved.current }).catch(() => {});
  }, [ready, doc.id]);

  useEffect(() => reader.current?.setMarks(marks.data ?? []), [marks.data, ready]);
  useEffect(() => reader.current?.forget(), [doc.status]);

  // toolbar next to the selection
  useEffect(() => {
    const done = () => setTimeout(async () => {
      const r = reader.current, sel = getSelection();
      if (!r || !sel || sel.isCollapsed || !box.current?.contains(sel.anchorNode)) return;
      const spot = sel.getRangeAt(0).getBoundingClientRect();
      const parts = await r.picked().catch(() => []);
      if (!parts.length) return;
      setMark(null);
      setPicked({ parts, tip: { x: spot.left + spot.width / 2, y: spot.top } });
    });
    const gone = () => getSelection()?.isCollapsed && setPicked(null);
    addEventListener("pointerup", done);
    addEventListener("keyup", done);
    document.addEventListener("selectionchange", gone);
    return () => {
      removeEventListener("pointerup", done);
      removeEventListener("keyup", done);
      document.removeEventListener("selectionchange", gone);
    };
  }, []);

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "f") {
        e.preventDefault();
        setFinding(true);
        document.getElementById("library-find")?.focus();
      } else if (e.key === "Escape") {
        setPicked(null);
        setMark(null);
      }
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, []);

  const highlight = async (color: Color) => {
    if (!picked) return;
    try {
      let last: Highlight | undefined;
      for (const p of picked.parts) last = await api.post<Highlight>(`/library/documents/${doc.id}/highlights`, { page: p.page, start: p.start, end: p.end, color });
      getSelection()?.removeAllRanges();
      if (last) setMark({ mark: last, tip: picked.tip });
      setPicked(null);
      await reloadMarks();
    } catch (e) {
      fail(e);
    }
  };
  const cards = async (text: string, n: number) => {
    setPicked(null);
    if (!text.trim()) return setSaid({ kind: "info", text: "This page has no text to make cards from." });
    setSaid({ kind: "info", text: "Preparing the cards…" });
    try {
      const { proposed } = await proposeCards(text, { title: `${doc.title}, p. ${n}`, href: docHref(doc.id, n) });
      setSaid({ kind: "ok", text: proposed ? `${proposed} card${proposed === 1 ? "" : "s"} waiting in the Cards inbox.` : "No card suggested for this text." });
    } catch (e) {
      // without the Cards module, the server does not know this address
      const absent = e instanceof ApiError && (e.status === 404 || e.status === 405);
      fail(absent ? new Error("The Cards module is not available. Nothing was created.") : e);
    }
  };
  const ask = () => {
    if (!picked) return;
    chat.set({ open: true, scope: { document: doc.id }, keep: false, quote: picked.parts.map((p) => p.text).join("\n") });
    setPicked(null);
  };

  return (
    <div className="library-reader">
      <header className="library-tools">
        <a className="library-back" href={`#${folderHref(doc.folder_id)}`} aria-label="Back to folder" title="Back to folder">◀</a>
        <button className="library-name" title="Rename, move, delete" onClick={() => editing.set({ kind: "doc", doc })}>{doc.title}</button>
        <PageJump at={at} pages={doc.pages} go={(n) => reader.current?.goTo(n)} />
        <div className="library-group" role="group" aria-label="Zoom">
          <button aria-label="Zoom out" onClick={() => reader.current?.zoom(-1)}>−</button>
          <button aria-label="Fit to width" title="Fit to width" onClick={() => reader.current?.zoom(0)}>{Math.round(scale * 100)} %</button>
          <button aria-label="Zoom in" onClick={() => reader.current?.zoom(1)}>+</button>
        </div>
        <div className="library-group">
          <button aria-pressed={finding} onClick={() => setFinding(!finding)}>Search</button>
          <button aria-pressed={side === "outline"} onClick={() => setSide(side === "outline" ? null : "outline")}>Contents</button>
          <button aria-pressed={side === "marks"} onClick={() => setSide(side === "marks" ? null : "marks")}>Highlights{marks.data?.length ? ` (${marks.data.length})` : ""}</button>
          <button onClick={() => void reader.current?.text(at).then((p) => cards(p.text, at), fail)}>Cards from this page</button>
        </div>
      </header>
      {finding && <Find doc={doc} at={at} reader={reader} close={() => setFinding(false)} />}
      <Status doc={doc} at={at} />
      {said && <Notice kind={said.kind} action={<Button small look="dark" onClick={() => setSaid(null)}>Close</Button>}>{said.text}</Notice>}
      <div className="library-stage">
        {side && (
          <aside aria-label={side === "marks" ? "Highlights" : "Contents"}>
            {side === "marks" ? <Marks list={marks.data ?? []} open={(m) => reader.current?.goTo(m.page, m.rects)} edit={(m, tip) => setMark({ mark: m, tip })} />
              : <Outline doc={doc.id} go={(n) => reader.current?.goTo(n)} />}
          </aside>
        )}
        <div className="library-well"><div ref={box} className="library-pages" tabIndex={0} aria-label={`Pages of ${doc.title}`}><div className="pdfViewer" /></div></div>
      </div>
      {picked && (
        <Pop tip={picked.tip} label="Selected text">
          {COLORS.map(([c, name]) => <button key={c} className={`dot ${c}`} aria-label={`Highlight in ${name.toLowerCase()}`} title={name} onClick={() => void highlight(c)} />)}
          <button onClick={() => void cards(picked.parts.map((p) => p.text).join("\n"), picked.parts[0]!.page)}>Create cards</button>
          <button onClick={ask}>Ask</button>
        </Pop>
      )}
      {mark && <MarkEditor key={mark.mark.id} {...mark} close={() => setMark(null)} saved={reloadMarks} />}
    </div>
  );
}

function PageJump({ at, pages, go }: { at: number; pages: number; go: (n: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(typed);
    if (Number.isInteger(n) && n > 0) go(Math.min(n, pages));
    setTyped(null);
  };
  return (
    <form className="library-group" onSubmit={submit}>
      <button type="button" aria-label="Previous page" disabled={at <= 1} onClick={() => go(at - 1)}>▲</button>
      <input aria-label={`Page, of ${pages}`} inputMode="numeric" size={3} value={typed ?? at} onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))} onFocus={(e) => e.target.select()} onBlur={() => setTyped(null)} />
      <span>/ {pages}</span>
      <button type="button" aria-label="Next page" disabled={at >= pages} onClick={() => go(at + 1)}>▼</button>
    </form>
  );
}

/** Reading progress, and pages whose OCR is not reliable. */
function Status({ doc, at }: { doc: Doc; at: number }) {
  const live = progress.use().reading.find((r) => r.id === doc.id);
  if (doc.status === "failed") return <p className="library-status bad">{doc.error}</p>;
  if (doc.status === "indexing") {
    const done = live?.done ?? doc.done;
    return <p className="library-status">Reading: {done} page{done === 1 ? "" : "s"} of {doc.pages}. Search and chat cover what has been read so far.<progress max={doc.pages} value={done} aria-label="Reading the document" /></p>;
  }
  if (doc.doubtful.includes(at)) return <p className="library-status bad">Page {at} poorly read (handwriting, image or blurry scan). Trust the page, not the recovered text.</p>;
  return null;
}

function Find({ doc, at, reader, close }: { doc: Doc; at: number; reader: { current: Reader | null }; close: () => void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ hits: Hit[]; total: number } | null>(null);
  const [current, setCurrent] = useState(0);
  const from = useRef(at);
  const show = useCallback((hits: Hit[], i: number) => {
    setCurrent(i);
    reader.current?.setHits(hits, i);
    const h = hits[i];
    if (h) reader.current?.goTo(h.page, h.rects);
  }, [reader]);
  useEffect(() => {
    if (query.trim().length < 2) {
      setFound(null);
      reader.current?.setHits([], -1);
      return;
    }
    const abort = new AbortController();
    const t = setTimeout(() => {
      api.get<{ hits: Hit[]; total: number }>(`/library/documents/${doc.id}/find?q=${encodeURIComponent(query)}`, abort.signal).then((r) => {
        setFound(r);
        show(r.hits, Math.max(0, r.hits.findIndex((h) => h.page >= from.current)));
      }, () => {});
    }, 200);
    return () => (clearTimeout(t), abort.abort());
  }, [query, doc.id, reader, show]);
  useEffect(() => {
    const r = reader;
    return () => r.current?.setHits([], -1);
  }, [reader]);
  const move = (step: number) => found?.hits.length && show(found.hits, (current + step + found.hits.length) % found.hits.length);
  return (
    <form className="library-find on-ink" role="search" onSubmit={(e) => (e.preventDefault(), move(1))} onKeyDown={(e) => {
      if (e.key === "Escape") close();
      if (e.key !== "Enter" || !e.shiftKey) return;
      e.preventDefault();
      move(-1);
    }}>
      <input id="library-find" className="input" autoFocus aria-label="Search this document" placeholder="Search this document" value={query} onChange={(e) => (from.current = at, setQuery(e.target.value))} />
      <span role="status">{found && (found.total ? `${current + 1} of ${found.hits.length < found.total ? `${found.hits.length} first` : found.total}` : "No results")}</span>
      <Button small look="quiet" aria-label="Previous result" disabled={!found?.hits.length} onClick={() => move(-1)}>▲</Button>
      <Button small look="quiet" type="submit" aria-label="Next result" disabled={!found?.hits.length}>▼</Button>
      <Button small look="dark" onClick={close}>Close</Button>
    </form>
  );
}

function Outline({ doc, go }: { doc: number; go: (n: number) => void }) {
  const { data, error } = useData<{ title: string; page: number; level: number }[]>(`/library/documents/${doc}/outline`);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (data && !data.length) return <p>This PDF has no table of contents.</p>;
  return <ul>{data?.map((o, i) => <li key={i} style={{ paddingLeft: `${o.level * 0.9}rem` }}><button onClick={() => go(o.page)}><span>{o.title}</span><em>{o.page}</em></button></li>)}</ul>;
}

function Marks({ list, open, edit }: { list: Highlight[]; open: (m: Highlight) => void; edit: (m: Highlight, tip: Tip) => void }) {
  if (!list.length) return <p>Select text on a page, then choose a colour.</p>;
  return (
    <ul>
      {list.map((m) => (
        <li key={m.id} className={`mark ${m.color}`}>
          <button onClick={() => open(m)}><span>{m.text.slice(0, 160)}</span><em>{m.page}</em></button>
          {m.note && <p>{m.note}</p>}
          <button className="link" onClick={(e) => edit(m, { x: e.clientX || 240, y: e.clientY || 200 })}>Edit</button>
        </li>
      ))}
    </ul>
  );
}

/** Small bar placed near a point of the screen, always fully visible. */
function Pop({ tip, label, children, wide }: { tip: Tip; label: string; children: React.ReactNode; wide?: boolean }) {
  const width = Math.min(wide ? 320 : 400, innerWidth - 16);
  const left = Math.min(Math.max(8, tip.x - width / 2), innerWidth - width - 8);
  const height = wide ? 230 : 60;
  const top = tip.y - height > 8 ? tip.y - height : Math.min(tip.y + 34, innerHeight - height - 8);
  return <div className={`library-pop ${wide ? "wide" : ""}`} role="group" aria-label={label} style={{ left, top, width }}>{children}</div>;
}

function MarkEditor({ mark, tip, close, saved }: { mark: Highlight; tip: Tip; close: () => void; saved: () => Promise<void> }) {
  const [note, setNote] = useState(mark.note);
  const [color, setColor] = useState(mark.color);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, end = true) => {
    try {
      await fn();
      await saved();
      if (end) close();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const url = `/library/highlights/${mark.id}`;
  return (
    <Pop tip={tip} label="Highlight" wide>
      <div className="row">
        {COLORS.map(([c, name]) => <button key={c} className={`dot ${c}`} aria-label={name} title={name} aria-pressed={c === color} onClick={() => (setColor(c), void run(() => api.patch(url, { color: c }), false))} />)}
        <button aria-label="Close" onClick={close}>✕</button>
      </div>
      <textarea className="input" aria-label="Note" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      {error && <p className="library-bad">{error}</p>}
      <div className="row">
        <Button small onClick={() => void run(() => api.patch(url, { note }))}>Save</Button>
        <Button small look="quiet" onClick={() => void run(() => api.delete(url))}>Delete</Button>
      </div>
    </Pop>
  );
}
