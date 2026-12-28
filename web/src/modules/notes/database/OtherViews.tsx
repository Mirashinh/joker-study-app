import { mediaUrl } from "../../../core/session";
import { DndContext, type DragEndEvent, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { PageIcon } from "../EmojiPicker";
import { anchorOf, type Anchor, Popup } from "../popup";
import { titleOf } from "../types";
import { CardBody } from "./Board";
import { addDays, addMonths, daysBetween, monthGrid, showDate, showDay, showMonth, today, weekday } from "./dates";
import { DATES, type DateValue, type Property, type Row, type View } from "./model";
import { type Bar, bars, daysOf, groupRows, valueOf } from "./query";
import { useWindow } from "./useWindow";
import { Tag, Value } from "./values";
import type { ViewProps } from "./view";

const dateOf = (view: View, properties: Property[]) => properties.find((p) => p.id === view.config.date && DATES.includes(p.type)) ?? properties.find((p) => p.type === "date") ?? properties.find((p) => DATES.includes(p.type));
const NoDate = () => <p className="notes-none light">This view places pages by date. Add a “Date” property first.</p>;

/** Shift a date by `n` days, leaving the time alone. */
const shift = (v: DateValue, n: number): DateValue => ({ start: addDays(v.start, n) + v.start.slice(10), end: v.end && addDays(v.end, n) + v.end.slice(10) });
const undated = (rows: Row[], p: Property) => rows.filter((r) => valueOf(r, p) === undefined);

function Undated({ rows, open }: { rows: Row[]; open: (id: number) => void }) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  if (!rows.length) return null;
  return (
    <>
      <button type="button" className="notes-toolbtn" onClick={(e) => setAnchor(anchorOf(e.currentTarget))}>No date ({rows.length})</button>
      {anchor && <Popup anchor={anchor} onClose={() => setAnchor(null)} label="Pages without a date" width={280}><RowList rows={rows} open={open} /></Popup>}
    </>
  );
}
const RowList = ({ rows, open }: { rows: Row[]; open: (id: number) => void }) => (
  <div className="notes-items">{rows.slice(0, 200).map((r) => <button type="button" key={r.id} className="notes-item" onClick={() => open(r.id)}><PageIcon icon={r.icon} /><span className="notes-item-label">{titleOf(r)}</span></button>)}</div>
);

// --- calendar

const LANES = 4;

export function Calendar({ db, view, rows, actions, readOnly, open, add }: ViewProps) {
  const [month, setMonth] = useState(today());
  const p = dateOf(view, db.properties);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const [more, setMore] = useState<{ anchor: Anchor; rows: Row[]; day: string } | null>(null);
  if (!p) return <NoDate />;
  const movable = p.type === "date" && !readOnly;
  const drop = ({ active, over }: DragEndEvent) => {
    const row = rows.find((r) => r.id === active.data.current?.row);
    const grabbed = active.data.current?.day as string;
    if (!over || !row || over.id === grabbed) return;
    void actions.setValues(row.id, { [p.id]: shift(valueOf(row, p) as DateValue, daysBetween(grabbed, String(over.id))) });
  };
  return (
    <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragEnd={drop}>
      <div className="notes-calbar">
        <b>{showMonth(month)}</b>
        <button type="button" className="notes-toolbtn" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>‹</button>
        <button type="button" className="notes-toolbtn" onClick={() => setMonth(today())}>Today</button>
        <button type="button" className="notes-toolbtn" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}>›</button>
        <Undated rows={undated(rows, p)} open={open} />
      </div>
      <div className="notes-cal">
        <div className="notes-weekdays">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <span key={d}>{d}</span>)}</div>
        {monthGrid(month).map((week) => {
          const found = bars(rows, p, week[0]!, week[6]!);
          return (
            <div className="notes-week" key={week[0]} style={{ gridTemplateRows: `30px repeat(${LANES}, 26px) 24px` }}>
              {week.map((day, i) => {
                const rest = found.filter((b) => b.lane >= LANES && b.start <= day && b.end >= day);
                return (
                  <Day key={day} day={day} col={i + 1} out={day.slice(0, 7) !== month.slice(0, 7)} onAdd={movable ? async () => {
                    const id = await add({ [p.id]: { start: day, end: null } });
                    if (id) open(id);
                  } : undefined}>
                    {rest.length > 0 && <button type="button" className="notes-moredays" onClick={(e) => setMore({ anchor: anchorOf(e.currentTarget), day, rows: found.filter((b) => b.start <= day && b.end >= day).map((b) => b.row) })}>+{rest.length}</button>}
                  </Day>);
              })}
              {found.filter((b) => b.lane < LANES).map((b) => <CalendarBar key={b.row.id} bar={b} week={week} movable={movable} open={open} />)}
            </div>);
        })}
      </div>
      {more && <Popup anchor={more.anchor} onClose={() => setMore(null)} label={showDay(more.day)} width={280}><div className="notes-group">{showDay(more.day)}</div><RowList rows={more.rows} open={open} /></Popup>}
    </DndContext>
  );
}

function Day({ day, col, out, onAdd, children }: { day: string; col: number; out: boolean; onAdd?: () => void; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: day });
  return (
    <div ref={setNodeRef} className="notes-day" data-out={out || undefined} data-today={day === today() || undefined} data-over={isOver || undefined} style={{ gridColumn: col }}>
      <time dateTime={day}>{Number(day.slice(8))}</time>{onAdd && <button type="button" aria-label={`Add on ${showDay(day)}`} onClick={onAdd}>+</button>}{children}
    </div>
  );
}

function CalendarBar({ bar, week, movable, open }: { bar: Bar; week: string[]; movable: boolean; open: (id: number) => void }) {
  const from = bar.start < week[0]! ? 0 : weekday(bar.start), to = bar.end > week[6]! ? 6 : weekday(bar.end);
  const { setNodeRef, listeners, attributes, transform } = useDraggable({ id: `bar:${bar.row.id}:${week[0]}`, data: { row: bar.row.id, day: week[from] }, disabled: !movable });
  return (
    <button type="button" ref={setNodeRef} {...attributes} {...listeners} className="notes-event" onClick={() => open(bar.row.id)}
      style={{ gridColumn: `${from + 1} / ${to + 2}`, gridRow: bar.lane + 2, transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined, zIndex: transform ? 5 : undefined }}>
      {bar.row.icon && <PageIcon icon={bar.row.icon} />}{titleOf(bar.row)}
    </button>
  );
}

// --- gallery and list

export function Gallery({ rows, shown, readOnly, open, add }: ViewProps) {
  const [limit, setLimit] = useState(60);
  return (
    <div className="notes-gallery">
      {rows.slice(0, limit).map((row) => (
        <button type="button" key={row.id} className="notes-card tall" onClick={() => open(row.id)}>
          <span className="notes-cardcover" style={{ backgroundImage: row.cover ? `url("${mediaUrl(row.cover)}")` : undefined }}>{!row.cover && <PageIcon icon={row.icon} />}</span>
          <CardBody row={row} shown={shown} />
        </button>))}
      {rows.length > limit && <button type="button" className="notes-addcard" onClick={() => setLimit(limit + 120)}>Show more ({rows.length - limit})</button>}
      {!readOnly && <button type="button" className="notes-addcard" onClick={async () => {
        const id = await add();
        if (id) open(id);
      }}>+ New</button>}
    </div>
  );
}

const LINE = 40;

export function List({ db, view, rows, shown, readOnly, inline, open, add }: ViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const by = view.config.group ? db.properties.find((p) => p.id === view.config.group) : undefined;
  const lines = useMemo(() => (by ? groupRows(rows, by).filter((g) => g.rows.length).flatMap((g) => [g, ...g.rows]) : rows), [rows, by]);
  const { from, to } = useWindow(box, lines.length, LINE);
  return (
    <>
      <div className="notes-list" ref={box} data-inline={inline || undefined}>
        <div style={{ height: lines.length * LINE, position: "relative" }}>
          {lines.slice(from, to).map((x, n) => {
            const style = { top: (from + n) * LINE, height: LINE };
            return "rows" in x
              ? <div key={`g${x.id}`} className="notes-grouprow" style={style}>{x.id === null ? x.name : <Tag option={{ id: x.id, name: x.name, color: x.color }} />}<small>{x.rows.length}</small></div>
              : <button type="button" key={`${from + n}`} className="notes-listrow" style={style} onClick={() => open(x.id)}><PageIcon icon={x.icon} /><b data-void={!x.title || undefined}>{titleOf(x)}</b>
                <span>{shown.map((p) => <Value key={p.id} row={x} property={p} />)}</span></button>;
          })}
        </div>
      </div>
      {!readOnly && <button type="button" className="notes-addrow still" onClick={async () => {
        const id = await add();
        if (id) open(id);
      }}>+ New</button>}
    </>
  );
}

// --- timeline

const SCALES = { mois: 34, trimestre: 12, année: 4 } as const;
const BAR = 38;

export function Timeline({ db, view, rows, actions, readOnly, inline, open }: ViewProps) {
  const p = dateOf(view, db.properties);
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState<keyof typeof SCALES>("mois");
  const day = SCALES[scale];
  const now = today();
  const sorted = !!view.config.sorts?.length;
  const dated = useMemo(() => {
    const found = p ? rows.flatMap((row) => {
      const days = daysOf(p, valueOf(row, p));
      return days ? [{ row, start: days[0], end: days[1] }] : [];
    }) : [];
    return sorted ? found : found.sort((a, b) => a.start.localeCompare(b.start));
  }, [rows, p, sorted]);
  const { first, count } = useMemo(() => {
    const starts = [...dated.map((d) => d.start), now].sort(), ends = [...dated.map((d) => d.end), now].sort();
    // A very distant date must not create a page spanning centuries.
    const min = starts[0]! < addDays(now, -3650) ? addDays(now, -3650) : starts[0]!, max = ends.at(-1)! > addDays(now, 3650) ? addDays(now, 3650) : ends.at(-1)!;
    const from = addMonths(min, -1);
    return { first: from, count: daysBetween(from, addMonths(max, 3)) };
  }, [dated, now]);
  const { from, to } = useWindow(box, dated.length, BAR, 52);
  const [wide, setWide] = useState({ a: 0, b: 60 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const see = () => setWide({ a: Math.floor(el.scrollLeft / day) - 40, b: Math.ceil((el.scrollLeft + el.clientWidth) / day) + 40 });
    el.addEventListener("scroll", see, { passive: true });
    see();
    return () => el.removeEventListener("scroll", see);
  }, [day]);
  const goTo = (d: string, smooth = false) => box.current?.scrollTo({ left: daysBetween(first, d) * day - box.current.clientWidth / 3, behavior: smooth ? "smooth" : "auto" });
  useEffect(() => void goTo(now), [first, day]);
  // On opening, show current pages rather than the oldest.
  const ready = dated.length > 0;
  useEffect(() => {
    const i = dated.findIndex((d) => d.end >= now);
    if (box.current && i > 3) box.current.scrollTop = (i - 2) * BAR;
  }, [ready]);
  const [held, setHeld] = useState<{ id: number; edge: "all" | "start" | "end"; days: number } | null>(null);
  if (!p) return <NoDate />;
  const movable = p.type === "date" && !readOnly;

  const grab = (e: React.PointerEvent, row: Row, edge: "all" | "start" | "end") => {
    if (!movable || e.button) return;
    e.stopPropagation();
    const el = e.currentTarget, x = e.clientX;
    el.setPointerCapture(e.pointerId);
    let days = 0;
    const move = (m: Event) => setHeld({ id: row.id, edge, days: (days = Math.round(((m as PointerEvent).clientX - x) / day)) });
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", () => {
      el.removeEventListener("pointermove", move);
      setHeld(null);
      if (!days) return edge === "all" ? open(row.id) : undefined;
      const v = valueOf(row, p) as DateValue;
      const next = edge === "all" ? shift(v, days) : edge === "start" ? { start: shift(v, days).start, end: v.end ?? v.start } : { start: v.start, end: addDays(v.end ?? v.start, days) + (v.end ?? v.start).slice(10) };
      if (next.end && next.end < next.start) return;
      void actions.setValues(row.id, { [p.id]: next });
    }, { once: true });
  };
  const months: { at: number; days: number; name: string }[] = [];
  for (let m = `${first.slice(0, 7)}-01`; daysBetween(first, m) < count; m = addMonths(m, 1)) {
    const at = daysBetween(first, m);
    if (at + 31 >= wide.a && at <= wide.b) months.push({ at, days: daysBetween(m, addMonths(m, 1)), name: showMonth(m) });
  }
  return (
    <>
      <div className="notes-calbar">
        {(Object.keys(SCALES) as (keyof typeof SCALES)[]).map((s) => <button type="button" key={s} className="notes-toolbtn" aria-pressed={s === scale} onClick={() => setScale(s)}>{s[0]!.toUpperCase() + s.slice(1)}</button>)}
        <button type="button" className="notes-toolbtn" onClick={() => goTo(now, true)}>Today</button>
        <Undated rows={undated(rows, p)} open={open} />
      </div>
      <div className="notes-timeline" ref={box} data-inline={inline || undefined}>
        <div style={{ width: count * day, height: dated.length * BAR + 60, backgroundSize: `${day * 7}px 100%`, backgroundPositionX: -weekday(first) * day }}>
          <div className="notes-months">
            {months.map((m) => <b key={m.at} style={{ left: m.at * day, width: m.days * day }}><span>{m.name}</span></b>)}
            {day > 20 && Array.from({ length: Math.max(0, Math.min(count, wide.b) - Math.max(0, wide.a)) }, (_, i) => Math.max(0, wide.a) + i).map((i) => {
              const d = addDays(first, i);
              return <i key={i} style={{ left: i * day, width: day }} data-today={d === now || undefined}>{Number(d.slice(8))}</i>;
            })}
          </div>
          <div className="notes-now" style={{ left: daysBetween(first, now) * day + day / 2 }} />
          {dated.slice(from, to).map(({ row, start, end }, n) => {
            const h = held?.id === row.id ? held : null;
            const a = daysBetween(first, start) + (h && h.edge !== "end" ? h.days : 0), b = daysBetween(first, end) + (h && h.edge !== "start" ? h.days : 0);
            return (
              <div key={row.id} role="button" tabIndex={0} className="notes-bartime" title={showDate(valueOf(row, p) as DateValue)} aria-label={titleOf(row)} style={{ top: (from + n) * BAR + 52, left: a * day, width: Math.max(1, b - a + 1) * day }}
                onPointerDown={(e) => grab(e, row, "all")} onClick={() => !movable && open(row.id)} onKeyDown={(e) => e.key === "Enter" && open(row.id)}>
                {movable && <span className="edge" onPointerDown={(e) => grab(e, row, "start")} />}
                <span className="name">{row.icon && <PageIcon icon={row.icon} />}{titleOf(row)}</span>
                {movable && <span className="edge end" onPointerDown={(e) => grab(e, row, "end")} />}
              </div>);
          })}
        </div>
      </div>
    </>
  );
}
