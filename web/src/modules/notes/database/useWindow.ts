import { type RefObject, useEffect, useState } from "react";

const EXTRA = 8;

/** Rows to draw in a scrolling area: only the visible ones, plus a margin. */
export function useWindow(box: RefObject<HTMLElement | null>, count: number, height: number, offset = 0) {
  const [range, setRange] = useState({ from: 0, to: 40 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const top = Math.max(0, el.scrollTop - offset);
      const from = Math.max(0, Math.floor(top / height) - EXTRA);
      const to = Math.ceil((top + el.clientHeight) / height) + EXTRA;
      setRange((r) => (r.from === from && r.to === to ? r : { from, to }));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => (el.removeEventListener("scroll", measure), watch.disconnect());
  }, [box, height, offset]);
  const to = Math.min(count, range.to);
  return { from: Math.min(range.from, Math.max(0, to - 1)), to };
}
