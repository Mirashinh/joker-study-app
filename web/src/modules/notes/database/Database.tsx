import { profileKey } from "../../../core/session";
import { useCallback, useEffect, useMemo, useState } from "react";
import { navigate } from "../../../core/router";
import { Button, Dialog } from "../../../ui";
import { PageIcon } from "../EmojiPicker";
import { type Anchor, anchorOf, Menu, PopupButton } from "../popup";
import { patchPage, usePageRef } from "../store";
import { pageHref, titleOf, UNTITLED } from "../types";
import { Board } from "./Board";
import { Calendar, Gallery, List, Timeline } from "./OtherViews";
import { AddView, FilterPanel, PropertiesPanel, SortPanel, VIEW_ICONS, ViewMenu } from "./panels";
import { Peek } from "./Peek";
import { countRules, propertyMap, rowsFor, shownProperties, valuesFromFilter } from "./query";
import { Table } from "./Table";
import { useDatabase } from "./useDatabase";
import type { ViewProps } from "./view";

const VIEWS = { table: Table, board: Board, calendar: Calendar, gallery: Gallery, list: List, timeline: Timeline };
const memory = (id: number) => `joker-notes-vue:${id}`;

/** A database and its views. Inside a page (`inline`), the block keeps the chosen view. */
export function DatabaseView({ id, inline = false, viewId, onView, readOnly = false }: { id: number; inline?: boolean; viewId?: string; onView?: (viewId: string) => void; readOnly?: boolean }) {
  const { db, error, setError, actions, question, setQuestion } = useDatabase(id);
  const name = usePageRef(id);
  const [chosen, setChosen] = useState(() => viewId || localStorage.getItem(profileKey(memory(id))) || "");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [peek, setPeek] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ anchor: Anchor; id: string } | null>(null);

  const view = db?.views.find((v) => v.id === chosen) ?? db?.views[0];
  const pick = (v: string) => {
    setChosen(v);
    if (inline) onView?.(v);
    else localStorage.setItem(profileKey(memory(id)), v);
  };
  const rows = useMemo(() => (db && view ? rowsFor(db.rows, view, db.properties, query) : []), [db, view, query]);
  const properties = db?.properties;
  const shown = useMemo(() => (view && properties ? shownProperties(view, properties) : []), [view, properties]);
  const mode = view?.config.open ?? "peek";
  const open = useCallback((row: number) => (mode === "page" ? navigate(pageHref(row)) : setPeek(row)), [mode]);
  useEffect(() => {
    if (!searching) setQuery("");
  }, [searching]);

  if (error && !db) return <p className="notes-error" role="alert">{error}</p>;
  if (!db || !view) return <p className="notes-loading">Loading…</p>;
  const save: ViewProps["save"] = (config) => void actions.saveView(view, { config });
  const add = (values: Record<string, unknown> = {}, template?: number) => actions.addRow({ ...valuesFromFilter(view.config.filter, propertyMap(db.properties)), ...values }, { template });
  const create = async (template?: number): Promise<void> => {
    const row = await add({}, template);
    if (row) open(row);
  };
  const View = VIEWS[view.type];
  const filters = countRules(view.config.filter), sorts = view.config.sorts?.length ?? 0;

  return (
    <div className={`notes-base ${inline ? "inline" : ""}`}>
      {inline && <InlineName key={(name ?? db).title} id={id} title={(name ?? db).title} icon={(name ?? db).icon} readOnly={readOnly} />}
      <div className="notes-basebar">
        <div className="notes-tabs" role="tablist" aria-label="Views">
          {db.views.map((v) => (
            <button type="button" role="tab" key={v.id} aria-selected={v.id === view.id} title={v.id === view.id && !readOnly ? "View settings" : undefined}
              onClick={(e) => (v.id === view.id && !readOnly ? setMenu({ anchor: anchorOf(e.currentTarget), id: v.id }) : pick(v.id))}><i aria-hidden>{VIEW_ICONS[v.type]}</i>{v.name}{v.id === view.id && !readOnly && <small aria-hidden> ▾</small>}</button>))}
          {!readOnly && <AddView db={db} actions={actions} onPick={pick} />}
        </div>
        <span className="notes-spacer" />
        {searching ? <input className="notes-basesearch" autoFocus type="search" value={query} placeholder="Search the database" aria-label="Search the database" onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setSearching(false))} onBlur={() => !query && setSearching(false)} />
          : <button type="button" className="notes-toolbtn" onClick={() => setSearching(true)}>Search</button>}
        {!readOnly && (
          <>
            <PopupButton className="notes-toolbtn" data-on={filters > 0 || undefined} content={(anchor, close) => <FilterPanel anchor={anchor} onClose={close} db={db} view={view} save={save} />}>Filter{filters > 0 && ` (${filters})`}</PopupButton>
            <PopupButton className="notes-toolbtn" data-on={sorts > 0 || undefined} content={(anchor, close) => <SortPanel anchor={anchor} onClose={close} db={db} view={view} save={save} />}>Sort{sorts > 0 && ` (${sorts})`}</PopupButton>
            <PopupButton className="notes-toolbtn" content={(anchor, close) => <PropertiesPanel anchor={anchor} onClose={close} db={db} view={view} save={save} actions={actions} />}>Properties</PopupButton>
            <span className="notes-new">
              <button type="button" onClick={() => create()}>New</button>
              <PopupButton aria-label="Templates" content={(anchor, close) => (
                <Menu anchor={anchor} onClose={close} label="Templates" width={270} items={[
                  { key: "blank", label: "Empty page", icon: "+", run: (): void => void create() },
                  ...db.templates.flatMap((t) => [
                    { key: `use${t.id}`, group: "Templates", label: titleOf(t), icon: <PageIcon icon={t.icon} />, run: (): void => void create(t.id) },
                    { key: `edit${t.id}`, group: "Templates", label: `Edit “${titleOf(t)}”`, icon: "✎", run: () => setPeek(t.id) },
                    { key: `del${t.id}`, group: "Templates", label: `Delete “${titleOf(t)}”`, icon: "✕", danger: true, run: () => void actions.trashRow(t.id) }]),
                  { key: "new", group: "Templates", label: "New template", icon: "★", run: () => void actions.addTemplate().then((t) => t && setPeek(t)) }]} />)}>▾</PopupButton>
            </span>
          </>)}
      </div>
      {error && <p className="notes-error" role="alert">{error} <button type="button" onClick={() => setError(null)}>Close</button></p>}
      <View key={view.id} db={db} view={view} rows={rows} shown={shown} actions={actions} readOnly={readOnly} inline={inline} save={save} open={open} add={add} />
      <p className="notes-count-line">{rows.length === db.rows.length ? `${rows.length} item${rows.length === 1 ? "" : "s"}` : `${rows.length} of ${db.rows.length}`}</p>
      {menu && <ViewMenu anchor={menu.anchor} onClose={() => setMenu(null)} db={db} view={db.views.find((v) => v.id === menu.id) ?? view} actions={actions} onPick={pick} />}
      {peek !== null && <Peek id={peek} onClose={() => setPeek(null)} onOpen={(p) => (setPeek(null), navigate(pageHref(p)))} />}
      <Dialog open={!!question} title="Change the type?" onClose={() => setQuestion(null)}>
        <p>{question?.text}</p>
        <div className="actions"><Button onClick={() => (question?.yes(), setQuestion(null))}>Change anyway</Button><Button look="quiet" autoFocus onClick={() => setQuestion(null)}>Cancel</Button></div>
      </Dialog>
    </div>
  );
}

/** Name of a database placed in a page: editable on the spot, with a link to open it alone. */
function InlineName({ id, title, icon, readOnly }: { id: number; title: string; icon: string | null; readOnly: boolean }) {
  const [text, setText] = useState(title);
  return (
    <div className="notes-basename">
      <PageIcon icon={icon} kind="database" />
      <input value={text} placeholder={UNTITLED} aria-label="Database name" readOnly={readOnly} onChange={(e) => setText(e.target.value)}
        onBlur={() => text !== title && void patchPage(id, { title: text }).catch(() => setText(title))} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
      <a href={`#${pageHref(id)}`}>Open</a>
    </div>
  );
}
