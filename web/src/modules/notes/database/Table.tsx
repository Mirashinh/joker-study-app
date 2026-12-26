import { closestCenter, DndContext, type DragEndEvent, PointerSensor, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { type KeyboardEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageIcon } from "../EmojiPicker";
import { type Anchor, anchorOf, type Item, Menu, PopupButton } from "../popup";
import { titleOf } from "../types";
import { AUTOMATIC, type Option, type Property, type Row, TITLE } from "./model";
import { AddProperty, PropertyMenu, TYPE_ICONS } from "./panels";
import { type Group, groupRows, valueOf } from "./query";
import { useWindow } from "./useWindow";
import { Tag, Value, ValueEditor } from "./values";
import type { ViewProps } from "./view";

const HEIGHT = 37;
const HEAD = 38;
const WIDE = { title: 280, other: 170 };

type Line = { kind: "row"; row: Row; group: string | null; key: string } | { kind: "group"; group: Group; open: boolean; key: string } | { kind: "add"; group: Group | null; key: string };

export function Table(props: ViewProps) {
  const { db, view, rows, shown, actions, readOnly, save, open, add } = props;
  const box = useRef<HTMLDivElement>(null);
  const columns = useMemo(() => [TITLE, ...shown], [shown]);
  const [resizing, setResizing] = useState<{ id: string; width: number } | null>(null);
  const widthOf = (p: Property) => (resizing?.id === p.id ? resizing.width : view.config.widths?.[p.id] ?? (p.id === TITLE.id ? WIDE.title : WIDE.other));
  const [at, setAt] = useState<{ key: string; col: number } | null>(null);
  const [edit, setEdit] = useState<{ row: Row; property: Property; anchor: Anchor; start?: string } | null>(null);
  const by = view.config.group ? db.properties.find((p) => p.id === view.config.group) : undefined;
  const collapsed = view.config.collapsed;
  const manual = !view.config.sorts?.length && !readOnly;

  const lines = useMemo<Line[]>(() => {
    const plain = (list: Row[], group: Group | null): Line[] => list.map((row) => ({ kind: "row", row, group: group?.id ?? null, key: `${group?.id ?? ""}:${row.id}` }));
    if (!by) return [...plain(rows, null), ...(readOnly ? [] : [{ kind: "add" as const, group: null, key: "add" }])];
    return groupRows(rows, by).filter((g) => g.id !== null || g.rows.length).flatMap((group): Line[] => {
      const isOpen = !collapsed?.includes(String(group.id));
      return [{ kind: "group", group, open: isOpen, key: `g:${group.id}` }, ...(isOpen ? [...plain(group.rows, group), ...(readOnly ? [] : [{ kind: "add" as const, group, key: `add:${group.id}` }])] : [])];
    });
  }, [rows, by, collapsed, readOnly]);
  const { from, to } = useWindow(box, lines.length, HEIGHT, HEAD);
  const total = columns.reduce((n, p) => n + widthOf(p), 0) + 44 + 44;
  const template = `44px ${columns.map((p) => `${widthOf(p)}px`).join(" ")} 44px`;

  const startEdit = useCallback((row: Row, property: Property, el: Element, start?: string) => {
    if (readOnly || AUTOMATIC.includes(property.type)) return;
    if (property.type === "checkbox") return void actions.setValues(row.id, { [property.id]: valueOf(row, property) === true ? null : true });
    setEdit({ row, property, anchor: anchorOf(el), start });
  }, [actions, readOnly]);
  const saveValue = (row: Row, p: Property, value: unknown) => (p.id === TITLE.id ? actions.rename(row.id, String(value ?? "")) : actions.setValues(row.id, { [p.id]: value }));
  const addOption = async (p: Property, option: Option, value: unknown, row: Row) => {
    const now = db.properties.find((x) => x.id === p.id)!;
    await actions.changeProperty(now, { config: { ...now.config, options: [...(now.config.options ?? []), option] } });
    await actions.setValues(row.id, { [p.id]: value });
  };

  const cellAt = (key: string, col: number) => box.current?.querySelector<HTMLElement>(`[data-cell="${CSS.escape(`${key}/${col}`)}"]`);
  const focus = (key: string, col: number) => {
    setAt({ key, col });
    const i = lines.findIndex((l) => l.key === key), el = box.current;
    if (!el || i < 0) return;
    const top = i * HEIGHT + HEAD;
    if (top < el.scrollTop + HEAD) el.scrollTop = top - HEAD;
    else if (top + HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + HEIGHT - el.clientHeight;
    cellAt(key, col)?.focus();
  };
  useEffect(() => {
    if (!at || edit) return;
    // The cell may only be drawn after scrolling.
    const turn = requestAnimationFrame(() => {
      const cell = cellAt(at.key, at.col);
      if (cell && document.activeElement !== cell && !cell.contains(document.activeElement)) cell.focus();
    });
    return () => cancelAnimationFrame(turn);
  }, [at, edit, from]);
  const keys = (e: KeyboardEvent, line: Line & { kind: "row" }, col: number) => {
    if (e.target !== e.currentTarget) return;
    const p = columns[col]!;
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (step) {
      e.preventDefault();
      let i = lines.indexOf(line) + step;
      while (lines[i] && lines[i]!.kind !== "row") i += step;
      if (lines[i]) focus(lines[i]!.key, col);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Tab") {
      const next = col + (e.key === "ArrowLeft" || (e.key === "Tab" && e.shiftKey) ? -1 : 1);
      if (next < 0 || next >= columns.length) return;
      e.preventDefault();
      focus(line.key, next);
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) open(line.row.id);
    else if (e.key === "Enter" || (e.key === " " && p.type === "checkbox")) {
      e.preventDefault();
      startEdit(line.row, p, e.currentTarget);
    } else if ((e.key === "Backspace" || e.key === "Delete") && p.id !== TITLE.id && !AUTOMATIC.includes(p.type) && !readOnly) void actions.setValues(line.row.id, { [p.id]: null });
    else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && (p.type === "text" || p.type === "number" || p.type === "url" || p.type === "email" || p.type === "phone")) {
      e.preventDefault();
      startEdit(line.row, p, e.currentTarget, e.key);
    }
  };

  const resize = (e: React.PointerEvent, p: Property) => {
    e.preventDefault();
    e.stopPropagation();
    const x = e.clientX, first = widthOf(p), el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let width = first;
    const move = (m: Event) => setResizing({ id: p.id, width: (width = Math.max(80, Math.min(900, first + (m as PointerEvent).clientX - x))) });
    const stop = () => {
      el.removeEventListener("pointermove", move);
      setResizing(null);
      if (width !== first) save({ widths: { ...view.config.widths, [p.id]: width } });
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", stop, { once: true });
  };
  const headMenu = (p: Property): Item[] => {
    const i = shown.indexOf(p), ids = shown.map((x) => x.id);
    const shift = (to: number) => save({ shown: ids.toSpliced(i, 1).toSpliced(to, 0, p.id) });
    return [
      { key: "asc", label: "Sort ascending", icon: "↑", run: () => save({ sorts: [{ prop: p.id, dir: "asc" }] }) }, { key: "desc", label: "Sort descending", icon: "↓", run: () => save({ sorts: [{ prop: p.id, dir: "desc" }] }) },
      ...(p.id === TITLE.id ? [] : [
        ...(i > 0 ? [{ key: "left", label: "Move left", icon: "←", run: () => shift(i - 1) }] : []), ...(i < shown.length - 1 ? [{ key: "right", label: "Move right", icon: "→", run: () => shift(i + 1) }] : []),
        { key: "hide", label: "Hide in this view", icon: "◌", run: () => save({ shown: ids.filter((x) => x !== p.id) }) }]),
    ];
  };

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const drop = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const moved = lines.find((l) => l.key === active.id), target = lines.find((l) => l.key === over.id);
    if (moved?.kind !== "row" || !target || target.kind === "group") return;
    const down = lines.indexOf(target) > lines.indexOf(moved);
    const next = target.kind === "add" ? null : down ? lines[lines.indexOf(target) + 1] : target;
    void actions.placeRow(moved.row.id, next?.kind === "row" ? next.row.id : null);
  };
  const more = (row: Row): Item[] => [
    { key: "open", label: "Open", icon: "↗", run: () => open(row.id) }, { key: "copy", label: "Duplicate", icon: "⧉", run: () => void actions.duplicateRow(row.id) },
    { key: "trash", label: "Move to trash", icon: "✕", danger: true, run: () => void actions.trashRow(row.id) }];

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={drop}>
      <div className="notes-table" ref={box} data-inline={props.inline || undefined} role="grid" aria-rowcount={rows.length} aria-label={view.name}>
        <div style={{ width: total }}>
          <div className="notes-thead" role="row" style={{ gridTemplateColumns: template }}>
            <span />
            {columns.map((p) => (
              <div key={p.id} role="columnheader" className="notes-th">
                {readOnly ? <span className="notes-thname"><i aria-hidden>{TYPE_ICONS[p.type]}</i>{p.name}</span> : (
                  <PopupButton className="notes-thname" content={(anchor, close) => (p.id === TITLE.id ? <Menu anchor={anchor} onClose={close} label="Name" width={210} items={headMenu(p)} />
                    : <PropertyMenu anchor={anchor} onClose={close} property={p} actions={actions} extra={headMenu(p)} />)}><i aria-hidden>{TYPE_ICONS[p.type]}</i><span>{p.name}</span></PopupButton>)}
                <span className="notes-resize" onPointerDown={(e) => resize(e, p)} aria-hidden />
              </div>
            ))}
            {!readOnly && <AddProperty actions={actions} className="notes-addcol" onAdded={(id) => view.config.shown && save({ shown: [...view.config.shown, id] })}>+</AddProperty>}
          </div>
          <div style={{ height: lines.length * HEIGHT, position: "relative" }}>
            {lines.slice(from, to).map((line, n) => {
              const style = { top: (from + n) * HEIGHT, height: HEIGHT };
              if (line.kind === "group") return (
                <button type="button" key={line.key} className="notes-grouprow" style={style} aria-expanded={line.open}
                  onClick={() => save({ collapsed: line.open ? [...(collapsed ?? []), String(line.group.id)] : (collapsed ?? []).filter((x) => x !== String(line.group.id)) })}>
                  <b aria-hidden>▸</b>{line.group.id === null ? <span>{line.group.name}</span> : <Tag option={{ id: line.group.id, name: line.group.name, color: line.group.color }} />}<small>{line.group.rows.length}</small>
                </button>);
              if (line.kind === "add") return (
                <button type="button" key={line.key} className="notes-addrow" style={style} onClick={async () => {
                  const id = await add(by && line.group?.id && line.group.id !== "false" ? { [by.id]: by.type === "checkbox" ? true : by.type === "multi_select" ? [line.group.id] : line.group.id } : {});
                  if (id) focus(`${line.group?.id ?? ""}:${id}`, 0);
                }}>+ New</button>);
              return <TableRow key={line.key} line={line} columns={columns} template={template} style={style} active={at?.key === line.key ? at.col : null} manual={manual} first={from + n === 0 && !at}
                onKeys={keys} onEdit={startEdit} onFocusCell={setAt} open={open} more={readOnly ? null : more} />;
            })}
          </div>
        </div>
      </div>
      {!rows.length && <p className="notes-none light">{db.rows.length ? "No row matches the filters or the search." : "This database is empty."}</p>}
      {edit && <ValueEditor property={db.properties.find((p) => p.id === edit.property.id) ?? edit.property} anchor={edit.anchor} start={edit.start}
        value={edit.property.id === TITLE.id ? edit.row.title : valueOf(edit.row, edit.property)} onSave={(v) => void saveValue(edit.row, edit.property, v)}
        onOption={(o, v) => void addOption(edit.property, o, v, edit.row)} onClose={() => setEdit(null)} />}
    </DndContext>
  );
}

interface RowProps {
  line: Line & { kind: "row" };
  columns: Property[];
  template: string;
  style: { top: number; height: number };
  active: number | null;
  first: boolean;
  manual: boolean;
  onKeys: (e: KeyboardEvent, line: Line & { kind: "row" }, col: number) => void;
  onEdit: (row: Row, p: Property, el: Element) => void;
  onFocusCell: (at: { key: string; col: number }) => void;
  open: (id: number) => void;
  more: ((row: Row) => Item[]) | null;
}

const TableRow = memo(function TableRow({ line, columns, template, style, active, first, manual, onKeys, onEdit, onFocusCell, open, more }: RowProps) {
  const { row, key } = line;
  const drag = useDraggable({ id: key, disabled: !manual });
  const drop = useDroppable({ id: key });
  const keysRef = useRef(onKeys);
  useEffect(() => void (keysRef.current = onKeys));
  return (
    <div ref={(el) => (drag.setNodeRef(el), drop.setNodeRef(el))} role="row" className="notes-tr" data-dragging={drag.isDragging || undefined} data-over={drop.isOver || undefined}
      style={{ ...style, gridTemplateColumns: template, transform: drag.transform ? `translate3d(0, ${drag.transform.y}px, 0)` : undefined }}>
      <span className="notes-rowtools">
        {more && <PopupButton className="notes-grip" aria-label={`Actions for ${titleOf(row)}`} {...(manual ? drag.listeners : {})}
          content={(anchor, close) => <Menu anchor={anchor} onClose={close} label="Row actions" width={220} items={more(row)} />}>⠿</PopupButton>}
      </span>
      {columns.map((p, col) => (
        <div key={p.id} role="gridcell" className="notes-td" data-type={p.type} data-cell={`${key}/${col}`} tabIndex={active === col || (first && col === 0) ? 0 : -1} aria-label={p.name}
          onFocus={(e) => e.target === e.currentTarget && active !== col && onFocusCell({ key, col })}
          onClick={(e) => onEdit(row, p, e.currentTarget)} onKeyDown={(e) => keysRef.current(e, line, col)}>
          {p.id === TITLE.id ? (
            <>
              {row.icon && <PageIcon icon={row.icon} />}<span className="notes-tdtitle" data-void={!row.title || undefined}>{titleOf(row)}</span>
              <button type="button" className="notes-open" tabIndex={-1} onClick={(e) => (e.stopPropagation(), open(row.id))}>Open</button>
            </>
          ) : <Value row={row} property={p} />}
        </div>
      ))}
    </div>
  );
}, (a, b) => a.line.row === b.line.row && a.line.key === b.line.key && a.columns === b.columns && a.template === b.template && a.style.top === b.style.top && a.active === b.active
  && a.first === b.first && a.manual === b.manual && a.onEdit === b.onEdit && a.open === b.open && !a.more === !b.more);
