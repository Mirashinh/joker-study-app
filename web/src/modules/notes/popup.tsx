import { type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** Point or element a menu attaches to. */
export type Anchor = { left: number; top: number; bottom: number; right: number };
/** Plain copy: a DOMRect loses its values when spread into another object. */
export const anchorOf = (el: Element): Anchor => {
  const { left, top, bottom, right } = el.getBoundingClientRect();
  return { left, top, bottom, right };
};

export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** Floating panel. Closes with Escape or an outside click, and returns focus to where it was. */
export function Popup({ anchor, onClose, children, className = "", label, width }:
  { anchor: Anchor; onClose: () => void; children: ReactNode; className?: string; label: string; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ opacity: 0, left: 0, top: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const fit = () => {
      const { offsetWidth: w, offsetHeight: h } = el, gap = 8;
      const under = anchor.bottom + 6 + h <= innerHeight - gap || anchor.top < innerHeight / 2;
      const left = Math.max(gap, Math.min(anchor.left, innerWidth - w - gap));
      setPlace(under
        ? { left, top: Math.min(anchor.bottom + 6, Math.max(gap, innerHeight - h - gap)), maxHeight: innerHeight - gap * 2 }
        : { left, bottom: innerHeight - anchor.top + 6, maxHeight: anchor.top - 6 - gap });
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [anchor]);
  const close = useRef(onClose);
  useEffect(() => void (close.current = onClose));
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = ref.current!;
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>("input, textarea, [data-first]") ?? el).focus({ preventScroll: true });
    const down = (e: PointerEvent) => {
      const popup = (e.target as Element).closest?.(".notes-popup");
      // A click in a menu opened from this one does not close it.
      if (!popup || !(popup === el || popup.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING)) close.current();
    };
    addEventListener("pointerdown", down, true);
    return () => {
      removeEventListener("pointerdown", down, true);
      if (el.contains(document.activeElement) || document.activeElement === document.body) before?.focus?.({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div ref={ref} className={`notes-popup ${className}`} style={{ ...place, width }} role="dialog" aria-label={label} tabIndex={-1}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}>
      {children}
    </div>, document.body);
}

export interface Item {
  key: string;
  label: ReactNode;
  /** Words searched in addition to the name. */
  words?: string;
  /** Name to search when `label` is not a text. */
  text?: string;
  icon?: ReactNode;
  hint?: ReactNode;
  group?: string;
  checked?: boolean;
  danger?: boolean;
  /** The menu stays open after the click. */
  stay?: boolean;
  /** Shown only while searching. */
  onlySearch?: boolean;
  run: () => void;
}

const nameOf = (i: Item) => i.text ?? (typeof i.label === "string" ? i.label : i.key);

/** Keep items where each searched word starts a word of the name or synonyms; names first. */
export function filterItems<T extends Item>(items: T[], query: string): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return items.filter((i) => !i.onlySearch);
  const score = (text: string) => {
    const t = ` ${fold(text).replace(/[-'’]/g, " ")}`;
    return words.every((w) => t.includes(` ${w}`)) ? 2 : words.every((w) => t.includes(w)) ? 1 : 0;
  };
  return items.map((item, i) => ({ item, i, s: score(nameOf(item)) * 10 + score(`${nameOf(item)} ${item.words ?? ""}`) }))
    .filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.item);
}

/** Keyboard list of actions: arrows, Enter, and search if `placeholder`. */
export function MenuList({ items, onClose, placeholder, onCreate }:
  { items: Item[]; onClose: () => void; placeholder?: string; onCreate?: (text: string) => Item | null }) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => {
    const found = filterItems(items, query);
    const extra = query.trim() && onCreate?.(query.trim());
    return extra ? [...found, extra] : found;
  }, [items, query, onCreate]);
  const active = Math.min(at, shown.length - 1);
  useEffect(() => void list.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" }), [active, query]);
  const pick = (item: Item | undefined) => {
    if (!item) return;
    if (!item.stay) onClose();
    item.run();
    if (item.stay) setQuery("");
  };
  const keys = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      setAt((active + step + shown.length) % Math.max(1, shown.length));
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      pick(shown[active]);
    }
  };
  let group: string | undefined;
  return (
    <div className="notes-menu" onKeyDown={keys}>
      {placeholder
        ? <input className="notes-search" autoFocus value={query} placeholder={placeholder} aria-label={placeholder}
            onChange={(e) => (setQuery(e.target.value), setAt(0))} />
        : <span tabIndex={0} data-first className="sr">Menu: arrows then Enter</span>}
      <div className="notes-items" ref={list} role="menu">
        {shown.map((item, i) => {
          const head = item.group !== group && item.group;
          group = item.group;
          return (
            <div key={item.key} role="none">
              {head && <div className="notes-group">{head}</div>}
              <button type="button" role="menuitem" tabIndex={-1} className={`notes-item ${item.danger ? "danger" : ""}`} data-active={i === active || undefined}
                aria-current={item.checked || undefined}
                onPointerMove={() => i !== active && setAt(i)} onClick={() => pick(item)}>
                {item.icon !== undefined && <span className="notes-item-icon" aria-hidden>{item.icon}</span>}
                <span className="notes-item-label">{item.label}</span>
                {item.checked && <span aria-hidden>✓</span>}
                {item.hint && <span className="notes-hint">{item.hint}</span>}
              </button>
            </div>
          );
        })}
        {!shown.length && <p className="notes-none">No results</p>}
      </div>
    </div>
  );
}

export function Menu({ anchor, onClose, label, width, ...list }:
  { anchor: Anchor; label: string; width?: number } & Parameters<typeof MenuList>[0]) {
  return <Popup anchor={anchor} onClose={onClose} label={label} width={width}><MenuList {...list} onClose={onClose} /></Popup>;
}

/** Button that opens a panel. `children` receives the position and the close function. */
export function PopupButton({ children, content, ...rest }:
  { children: ReactNode; content: (anchor: Anchor, close: () => void) => ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "content" | "children">) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  return (
    <>
      <button type="button" {...rest} aria-haspopup="dialog" aria-expanded={!!anchor}
        onClick={(e) => (e.stopPropagation(), setAnchor(anchor ? null : anchorOf(e.currentTarget)))}>{children}</button>
      {anchor && content(anchor, () => setAnchor(null))}
    </>
  );
}
