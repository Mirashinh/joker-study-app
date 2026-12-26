import { lazy, Suspense, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

// PageView loads databases, and a database opens pages: the lazy import avoids the loop.
const PageView = lazy(() => import("../PageView").then((m) => ({ default: m.PageView })));

/** Page opened on the side, without leaving the database. */
export function Peek({ id, onClose, onOpen }: { id: number; onClose: () => void; onOpen: (id: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => void (close.current = onClose));
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    // Escape first closes a menu open in the page: check before that menu reacts.
    let busy = false;
    const look = () => void (busy = !!document.querySelector(".notes-popup, dialog[open], .notes-history, .bn-formatting-toolbar"));
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) close.current();
    };
    addEventListener("keydown", look, true);
    addEventListener("keydown", keys);
    return () => (removeEventListener("keydown", look, true), removeEventListener("keydown", keys), before?.focus?.({ preventScroll: true }));
  }, []);
  return createPortal(
    <div className="notes-peekbox">
      <button type="button" className="notes-peekveil" aria-label="Close preview" tabIndex={-1} onClick={onClose} />
      <div className="notes notes-peek" ref={ref} role="dialog" aria-modal="true" aria-label="Page preview" tabIndex={-1}>
        <button type="button" className="notes-peekclose" aria-label="Close" onClick={onClose}>✕</button>
        <Suspense fallback={<p className="notes-loading notes-first">Opening…</p>}><PageView key={id} id={id} peek onOpen={onOpen} onSearch={() => {}} onGone={onClose} /></Suspense>
      </div>
    </div>, document.body);
}
