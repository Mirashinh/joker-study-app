import { closestCorners, DndContext, type DragEndEvent, DragOverlay, KeyboardSensor, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { useState } from "react";
import { PageIcon } from "../EmojiPicker";
import { Menu, PopupButton } from "../popup";
import { titleOf } from "../types";
import { GROUPABLE, type Property, type Row } from "./model";
import { type Group, groupRows, regroup, valueOf } from "./query";
import { Value } from "./values";
import type { ViewProps } from "./view";

const STEP = 40;

/** Summary of a row: its name and filled properties. */
export function CardBody({ row, shown, skip }: { row: Row; shown: Property[]; skip?: string }) {
  return (
    <>
      <b className="notes-cardtitle" data-void={!row.title || undefined}>{row.icon && <PageIcon icon={row.icon} />}{titleOf(row)}</b>
      {shown.filter((p) => p.id !== skip && (p.type === "checkbox" || valueOf(row, p) !== undefined)).map((p) => (
        <span key={p.id} className="notes-cardvalue" title={p.name}>{p.type === "checkbox" && <small>{p.name}</small>}<Value row={row} property={p} /></span>))}
    </>
  );
}

export function Board(props: ViewProps) {
  const { db, view, rows, shown, actions, readOnly, save, open, add } = props;
  const p = db.properties.find((x) => x.id === view.config.group && GROUPABLE.includes(x.type)) ?? db.properties.find((x) => GROUPABLE.includes(x.type));
  const [held, setHeld] = useState<Row | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  if (!p) return <p className="notes-none light">The board groups cards by status, select or checkbox. Add one of these properties first.</p>;
  const hidden = view.config.collapsed ?? [];
  const all = groupRows(rows, p);
  const groups = all.filter((g) => !hidden.includes(String(g.id)) && (g.id !== null || g.rows.length));
  const drop = ({ active, over }: DragEndEvent) => {
    setHeld(null);
    if (!over) return;
    const { row, group: from } = active.data.current as { row: Row; group: string | null };
    const { group: to, before } = over.data.current as { group: string | null; before: Row | null };
    if (before?.id === row.id && from === to) return;
    if (from !== to) void actions.setValues(row.id, { [p.id]: regroup(row, p, from, to) });
    // Without a sort, the card keeps the place where it is dropped.
    if (!view.config.sorts?.length && before && before.id !== row.id) void actions.placeRow(row.id, before.id);
  };
  const valueFor = (id: string | null) => (id === null || id === "false" ? {} : { [p.id]: p.type === "checkbox" ? true : p.type === "multi_select" ? [id] : id });
  return (
    <DndContext sensors={sensors} collisionDetection={(a) => (pointerWithin(a).length ? pointerWithin(a).sort((x) => (String(x.id).startsWith("card") ? -1 : 1)) : closestCorners(a))}
      onDragStart={(e) => setHeld((e.active.data.current as { row: Row }).row)} onDragEnd={drop} onDragCancel={() => setHeld(null)}>
      <div className="notes-board">
        {groups.map((g) => (
          <Column key={String(g.id)} group={g} shown={shown} property={p} readOnly={readOnly} open={open} onHide={() => save({ collapsed: [...hidden, String(g.id)] })}
            onAdd={async () => {
              const id = await add(valueFor(g.id));
              if (id) open(id);
            }} />))}
        {hidden.length > 0 && (
          <div className="notes-hiddencols"><b>Hidden</b>{all.filter((g) => hidden.includes(String(g.id))).map((g) => (
            <button type="button" key={String(g.id)} onClick={() => save({ collapsed: hidden.filter((x) => x !== String(g.id)) })}>{g.name} <small>{g.rows.length}</small></button>))}</div>)}
      </div>
      <DragOverlay dropAnimation={null}>{held && <div className="notes-card held"><CardBody row={held} shown={shown} skip={p.id} /></div>}</DragOverlay>
    </DndContext>
  );
}

function Column({ group: g, shown, property, readOnly, open, onAdd, onHide }: { group: Group; shown: Property[]; property: Property; readOnly: boolean; open: (id: number) => void; onAdd: () => void; onHide: () => void }) {
  const [limit, setLimit] = useState(STEP);
  const { setNodeRef, isOver } = useDroppable({ id: `col:${g.id}`, data: { group: g.id, before: null } });
  return (
    <section className="notes-col" data-over={isOver || undefined} data-color={g.color} ref={setNodeRef} aria-label={g.name}>
      <header>
        <h3>{g.name}</h3><span>{g.rows.length}</span>
        {!readOnly && <PopupButton aria-label={`Column actions ${g.name}`} content={(anchor, close) => <Menu anchor={anchor} onClose={close} label="Column" width={200} items={[{ key: "hide", label: "Hide column", icon: "◌", run: onHide }]} />}>⋯</PopupButton>}
      </header>
      {g.rows.slice(0, limit).map((row) => <Card key={row.id} row={row} group={g.id} shown={shown} skip={property.id} readOnly={readOnly} open={open} />)}
      {g.rows.length > limit && <button type="button" className="notes-addrow" onClick={() => setLimit(limit + STEP * 2)}>Show more ({g.rows.length - limit})</button>}
      {!readOnly && <button type="button" className="notes-addrow" onClick={onAdd}>+ New</button>}
    </section>
  );
}

function Card({ row, group, shown, skip, readOnly, open }: { row: Row; group: string | null; shown: Property[]; skip: string; readOnly: boolean; open: (id: number) => void }) {
  const drag = useDraggable({ id: `drag:${group}:${row.id}`, data: { row, group }, disabled: readOnly });
  const drop = useDroppable({ id: `card:${group}:${row.id}`, data: { group, before: row } });
  return (
    <div ref={(el) => (drag.setNodeRef(el), drop.setNodeRef(el))} className="notes-card" data-dragging={drag.isDragging || undefined} data-over={(drop.isOver && !drag.isDragging) || undefined}
      {...drag.attributes} {...drag.listeners} role="button" tabIndex={0} aria-label={titleOf(row)} onClick={() => open(row.id)}
      onKeyDown={(e) => (e.key === "Enter" ? (e.preventDefault(), open(row.id)) : drag.listeners?.onKeyDown?.(e))}>
      <CardBody row={row} shown={shown} skip={skip} />
    </div>
  );
}
