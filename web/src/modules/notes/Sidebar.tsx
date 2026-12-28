import { profileKey } from "../../core/session";
import { closestCenter, DndContext, type DragEndEvent, type DragMoveEvent, KeyboardSensor, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useEffect, useMemo, useState } from "react";
import { navigate } from "../../core/router";
import { PageIcon } from "./EmojiPicker";
import { pageMenu } from "./pageMenu";
import { Menu, PopupButton } from "./popup";
import { loadTree, movePage, newPage, recovered, useTree } from "./store";
import { ancestors, type Drop, dropPlace, type TreeRow, visibleRows } from "./tree";
import { pageHref, titleOf } from "./types";

const STEP = 14;
const OPEN_KEY = "joker-notes-ouverts";
const readOpen = () => new Set<number>(JSON.parse(localStorage.getItem(profileKey(OPEN_KEY)) ?? "[]") as number[]);

/** Page tree: click to open, drag to sort, to the right to nest. */
export function Sidebar({ path }: { path: string[] }) {
  const { pages, error } = useTree();
  const [open, setOpen] = useState(readOpen);
  const [drag, setDrag] = useState<{ id: number; place: Drop | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const current = Number(path[0]) || null;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  useEffect(() => void recovered().then(loadTree), []);
  useEffect(() => localStorage.setItem(profileKey(OPEN_KEY), JSON.stringify([...open])), [open]);
  // The open page is always visible in the tree.
  useEffect(() => {
    if (!pages || !current) return;
    const above = ancestors(pages, current);
    if (above.some((id) => !open.has(id))) setOpen(new Set([...open, ...above]));
  }, [pages, current]);

  const rows = useMemo(() => visibleRows(pages ?? [], open, drag?.id), [pages, open, drag?.id]);
  const attempt = async (fn: () => Promise<unknown>) => {
    setProblem(null);
    try {
      await fn();
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  const aim = (e: DragMoveEvent | DragEndEvent) => (e.over ? dropPlace(rows, Number(e.active.id), Number(e.over.id), Math.round(e.delta.x / STEP)) : null);
  const drop = (e: DragEndEvent) => {
    const place = aim(e), id = Number(e.active.id);
    // Releasing the mouse on a link would open it: that click is ignored.
    const stop = (click: Event) => click.preventDefault();
    addEventListener("click", stop, true);
    setTimeout(() => removeEventListener("click", stop, true), 50);
    setDrag(null);
    if (!place || (!e.delta.x && !e.delta.y)) return;
    if (place.parent_id) setOpen(new Set([...open, place.parent_id]));
    void attempt(() => movePage(id, { parent_id: place.parent_id, after_id: place.after_id, first: place.first }));
  };
  const flip = (id: number) => {
    const next = new Set(open);
    if (!next.delete(id)) next.add(id);
    setOpen(next);
  };
  const favourites = (pages ?? []).filter((p) => p.favourite);

  return (
    <div className="notes-side">
      <div className="notes-side-tools">
        <button type="button" onClick={() => navigate("/notes/search")}>Search <kbd>⌘K</kbd></button>
      </div>
      {(error || problem) && <p className="notes-error" role="alert">{error ?? problem}</p>}
      {favourites.length > 0 && (
        <>
          <h3>Favourites</h3>
          <ul>{favourites.map((p) => (
            <li key={p.id} className="notes-row" data-current={p.id === current || undefined}>
              <a href={`#${pageHref(p.id)}`} aria-current={p.id === current ? "page" : undefined}><PageIcon icon={p.icon} kind={p.kind} /><span>{titleOf(p)}</span></a>
            </li>))}</ul>
        </>
      )}
      <h3>Pages <button type="button" aria-label="New page" title="New page" onClick={() => attempt(() => newPage())}>+</button></h3>
      {pages?.length === 0 && <p className="notes-hintline">No pages. Create the first one with +.</p>}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={(e) => setDrag({ id: Number(e.active.id), place: null })}
        onDragMove={(e) => setDrag({ id: Number(e.active.id), place: aim(e) })} onDragEnd={drop} onDragCancel={() => setDrag(null)}>
        <SortableContext items={rows.map((r) => r.page.id)} strategy={verticalListSortingStrategy}>
          <ul>
            {rows.map((r) => <Row key={r.page.id} row={r} current={r.page.id === current} depth={drag?.id === r.page.id ? drag.place?.depth ?? r.depth : r.depth}
              target={drag?.place?.parent_id === r.page.id} onFlip={() => flip(r.page.id)}
              onAdd={() => attempt(async () => (setOpen(new Set([...open, r.page.id])), newPage("page", r.page.id)))} attempt={attempt} />)}
          </ul>
        </SortableContext>
      </DndContext>
      <div className="notes-side-foot">
        <a href="#/notes/import" aria-current={path[0] === "import" ? "page" : undefined}>Import</a>
        <a href="#/notes/trash" aria-current={path[0] === "trash" ? "page" : undefined}>Trash</a>
      </div>
    </div>
  );
}

function Row({ row: { page, open, parent }, depth, current, target, onFlip, onAdd, attempt }:
  { row: TreeRow; depth: number; current: boolean; target: boolean; onFlip: () => void; onAdd: () => void; attempt: (fn: () => Promise<unknown>) => Promise<void> }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: page.id });
  return (
    <li ref={setNodeRef} className="notes-row" data-current={current || undefined} data-dragging={isDragging || undefined} data-target={target || undefined}
      style={{ paddingLeft: depth * STEP, transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined, transition }}>
      <button type="button" className="notes-flip" aria-label={open ? "Collapse" : "Expand"} aria-expanded={parent ? open : undefined} data-none={!parent || undefined} onClick={onFlip}>▸</button>
      <a href={`#${pageHref(page.id)}`} aria-current={current ? "page" : undefined} {...attributes} {...listeners} role="link" draggable={false}>
        <PageIcon icon={page.icon} kind={page.kind} /><span>{titleOf(page)}</span>
      </a>
      <PopupButton className="notes-more" aria-label={`Actions for ${titleOf(page)}`} content={(anchor, close) => (
        <Menu anchor={anchor} onClose={close} label="Page actions" width={240} items={pageMenu(page, attempt)} />)}>⋯</PopupButton>
      {page.kind === "page" && <button type="button" className="notes-more" aria-label={`Add a page inside ${titleOf(page)}`} onClick={onAdd}>+</button>}
    </li>
  );
}
