import { useEffect, useRef, useState } from "react";
import { api } from "../../core/api";
import { navigate } from "../../core/router";
import { PageIcon } from "./EmojiPicker";
import { type Hit, pageHref, type PageRef, titleOf } from "./types";

/** \x02 and \x03 surround the words found; the text is never read as HTML. */
const Snippet = ({ text }: { text: string }) => (
  <>{text.split("\x02").map((part, i) => {
    const [hit, rest] = part.split("\x03");
    return i === 0 ? part : <span key={i}><mark>{hit}</mark>{rest}</span>;
  })}</>
);

export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) ref.current?.showModal();
    else ref.current?.close();
  }, [open]);
  return (
    <dialog ref={ref} className="notes-search-dialog" aria-label="Search notes" onClose={() => open && onClose()}
      onClick={(e) => e.target === ref.current && onClose()}>
      {open && <SearchBox onClose={onClose} />}
    </dialog>
  );
}

function SearchBox({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<(PageRef & Partial<Hit>)[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        setHits(await api.get<PageRef[]>(query.trim() ? `/notes/search?q=${encodeURIComponent(query)}` : "/notes/recent?limit=10", stop.signal));
        setError(null);
        setAt(0);
      } catch (e) {
        if (!stop.signal.aborted) setError((e as Error).message);
      }
    }, query ? 90 : 0);
    return () => (stop.abort(), clearTimeout(timer));
  }, [query]);
  const go = (id: number | undefined) => {
    if (id === undefined) return;
    onClose();
    // After closing: the /search address goes back first.
    setTimeout(() => navigate(pageHref(id)), 30);
  };
  return (
    <div className="notes-searchbox">
      <input autoFocus type="search" placeholder="Search a title or a word" aria-label="Search a title or a word" value={query} onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
          if (step && hits.length) {
            e.preventDefault();
            setAt((at + step + hits.length) % hits.length);
          } else if (e.key === "Enter") go(hits[at]?.id);
          else if (e.key === "Escape") {
            // The browser's search field would clear itself instead of closing.
            e.preventDefault();
            onClose();
          }
        }} />
      {error && <p className="notes-error" role="alert">{error}</p>}
      <div className="notes-items" role="listbox" aria-label="Results">
        {!query && hits.length > 0 && <div className="notes-group">Young</div>}
        {hits.map((h, i) => (
          <button type="button" role="option" aria-selected={i === at} data-active={i === at || undefined} key={h.id} className="notes-item" onPointerMove={() => setAt(i)} onClick={() => go(h.id)}>
            <PageIcon icon={h.icon} kind={h.kind} />
            <span className="notes-item-label"><b>{titleOf(h)}</b>{h.snippet?.trim() && <small><Snippet text={h.snippet} /></small>}</span>
            {h.parent && <span className="notes-hint">{h.parent}</span>}
          </button>
        ))}
        {query && !hits.length && !error && <p className="notes-none">No results for “{query}”</p>}
      </div>
    </div>
  );
}
