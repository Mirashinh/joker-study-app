import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useState } from "react";
import { useData } from "../../../core/useData";
import { type Anchor, type Item, Menu, MenuList, Popup, PopupButton } from "../popup";
import { type Database, DATES, type Filter, GROUPABLE, NUMERIC, type Option, type Property, type PropertyType, type Rollup, type RowLink, type Rule, TITLE, TYPE_NAMES, type View, VIEW_NAMES, type ViewConfig, type ViewType } from "./model";
import { isFilter, optionsOf, shownProperties, testsFor } from "./query";
import type { Actions } from "./useDatabase";
import { newOption, Tag } from "./values";

type Save = (config: Partial<ViewConfig>) => void;

export const TYPE_ICONS: Record<PropertyType, string> = {
  text: "T", number: "#", select: "▾", multi_select: "≔", status: "◐", date: "▦", checkbox: "☑", url: "↗", email: "@", phone: "☎", files: "⎘",
  created_time: "⏱", edited_time: "✎", unique_id: "N°", relation: "↔", rollup: "Σ", formula: "ƒ",
};
export const VIEW_ICONS: Record<ViewType, string> = { table: "▤", board: "▥", calendar: "▦", gallery: "▣", list: "≡", timeline: "▬" };

const typeItems = (run: (t: PropertyType) => void, now?: PropertyType): Item[] =>
  (Object.keys(TYPE_NAMES) as PropertyType[]).map((t) => ({ key: t, label: TYPE_NAMES[t], icon: TYPE_ICONS[t], checked: now === t || undefined, run: () => run(t) }));

// --- filters

const firstRule = (p: Property): Rule => ({ prop: p.id, test: testsFor(p.type)[0]!.id });

/** Conditions of a view, with nested "and" / "or" groups. */
export function FilterPanel({ anchor, onClose, db, view, save }: { anchor: Anchor; onClose: () => void; db: Database; view: View; save: Save }) {
  const filter = view.config.filter ?? { op: "and", rules: [] };
  return (
    <Popup anchor={anchor} onClose={onClose} label="Filters" width={560} className="notes-panel">
      <FilterGroup filter={filter} properties={[TITLE, ...db.properties]} depth={0} onChange={(f) => save({ filter: f.rules.length ? f : undefined })} />
    </Popup>
  );
}

function FilterGroup({ filter, properties, depth, onChange, onRemove }:
  { filter: Filter; properties: Property[]; depth: number; onChange: (f: Filter) => void; onRemove?: () => void }) {
  const set = (i: number, rule: Rule | Filter | null) => onChange({ ...filter, rules: filter.rules.flatMap((r, n) => (n === i ? (rule ? [rule] : []) : [r])) });
  return (
    <div className="notes-filters" data-depth={depth}>
      {!filter.rules.length && <p className="notes-none">No conditions: everything is shown.</p>}
      {filter.rules.map((rule, i) => (
        <div className="notes-rule" key={i}>
          {i === 0 ? <span className="notes-op">If</span> : i === 1
            ? <select className="notes-op" aria-label="Combine conditions" value={filter.op} onChange={(e) => onChange({ ...filter, op: e.target.value as Filter["op"] })}><option value="and">and</option><option value="or">or</option></select>
            : <span className="notes-op">{filter.op === "and" ? "and" : "or"}</span>}
          {isFilter(rule) ? <FilterGroup filter={rule} properties={properties} depth={depth + 1} onChange={(f) => set(i, f)} onRemove={() => set(i, null)} />
            : <RuleRow rule={rule} properties={properties} onChange={(r) => set(i, r)} onRemove={() => set(i, null)} />}
        </div>
      ))}
      <div className="notes-popup-foot">
        <button type="button" data-first onClick={() => onChange({ ...filter, rules: [...filter.rules, firstRule(properties[0]!)] })}>+ Condition</button>
        {depth < 2 && <button type="button" onClick={() => onChange({ ...filter, rules: [...filter.rules, { op: filter.op === "and" ? "or" : "and", rules: [firstRule(properties[0]!)] }] })}>+ Group</button>}
        {onRemove ? <button type="button" onClick={onRemove}>Remove group</button> : filter.rules.length > 0 && <button type="button" onClick={() => onChange({ op: "and", rules: [] })}>Remove all</button>}
      </div>
    </div>
  );
}

function RuleRow({ rule, properties, onChange, onRemove }: { rule: Rule; properties: Property[]; onChange: (r: Rule) => void; onRemove: () => void }) {
  const p = properties.find((x) => x.id === rule.prop);
  const tests = p ? testsFor(p.type) : [];
  const needs = tests.find((t) => t.id === rule.test)?.needs ?? "nothing";
  const value = String(rule.value ?? "");
  return (
    <>
      <select aria-label="Column" value={p?.id ?? ""} onChange={(e) => onChange(firstRule(properties.find((x) => x.id === e.target.value)!))}>
        {!p && <option value="">Deleted column</option>}
        {properties.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <select aria-label="Condition" value={rule.test} onChange={(e) => {
        const next = tests.find((t) => t.id === e.target.value)!;
        onChange({ prop: rule.prop, test: next.id, ...(next.needs === needs ? { value: rule.value } : {}) });
      }}>{tests.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
      {needs === "option" ? <select aria-label="Value" value={value} onChange={(e) => onChange({ ...rule, value: e.target.value })}><option value="">Choose…</option>{optionsOf(p!).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
        : needs === "nothing" ? <span /> : <input aria-label="Value" type={needs === "day" ? "date" : needs === "number" ? "number" : "text"} step="any" value={value} placeholder="Value" onChange={(e) => onChange({ ...rule, value: e.target.value })} />}
      <button type="button" className="notes-x" aria-label="Remove condition" onClick={onRemove}>✕</button>
    </>
  );
}

// --- sorts

export function SortPanel({ anchor, onClose, db, view, save }: { anchor: Anchor; onClose: () => void; db: Database; view: View; save: Save }) {
  const sorts = view.config.sorts ?? [];
  const all = [TITLE, ...db.properties];
  const free = all.filter((p) => !sorts.some((s) => s.prop === p.id));
  const set = (next: typeof sorts) => save({ sorts: next.length ? next : undefined });
  return (
    <Popup anchor={anchor} onClose={onClose} label="Sorts" width={420} className="notes-panel">
      <div className="notes-filters">
        {!sorts.length && <p className="notes-none">No sort: the order is the one you set by dragging.</p>}
        {sorts.map((s, i) => (
          <div className="notes-rule sorts" key={s.prop}>
            <select aria-label="Column" value={s.prop} onChange={(e) => set(sorts.map((x, n) => (n === i ? { ...x, prop: e.target.value } : x)))}>
              {!all.some((p) => p.id === s.prop) && <option value={s.prop}>Deleted column</option>}
              {all.filter((p) => p.id === s.prop || free.includes(p)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <select aria-label="Direction" value={s.dir} onChange={(e) => set(sorts.map((x, n) => (n === i ? { ...x, dir: e.target.value as "asc" | "desc" } : x)))}><option value="asc">Ascending</option><option value="desc">Descending</option></select>
            <button type="button" className="notes-x" aria-label="Remove sort" onClick={() => set(sorts.filter((_, n) => n !== i))}>✕</button>
          </div>
        ))}
        {free.length > 0 && <div className="notes-popup-foot"><button type="button" data-first onClick={() => set([...sorts, { prop: free[0]!.id, dir: "asc" }])}>+ Sort</button></div>}
      </div>
    </Popup>
  );
}

// --- columns

export function PropertiesPanel({ anchor, onClose, db, view, save, actions }: { anchor: Anchor; onClose: () => void; db: Database; view: View; save: Save; actions: Actions }) {
  const shown = shownProperties(view, db.properties);
  const list = [...shown, ...db.properties.filter((p) => !shown.includes(p))];
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const write = (order: Property[], visible: Set<string>) => save({ shown: order.filter((p) => visible.has(p.id)).map((p) => p.id) });
  const visible = new Set(shown.map((p) => p.id));
  return (
    <Popup anchor={anchor} onClose={onClose} label="Properties" width={300} className="notes-panel">
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
        if (over && active.id !== over.id) write(arrayMove(list, list.findIndex((p) => p.id === active.id), list.findIndex((p) => p.id === over.id)), visible);
      }}>
        <SortableContext items={list.map((p) => p.id)} strategy={verticalListSortingStrategy}>
          {list.map((p) => <PropertyLine key={p.id} property={p} on={visible.has(p.id)} onFlip={() => {
            const next = new Set(visible);
            if (!next.delete(p.id)) next.add(p.id);
            write(list, next);
          }} menu={(a, close) => <PropertyMenu anchor={a} onClose={close} property={p} actions={actions} />} />)}
        </SortableContext>
      </DndContext>
      <div className="notes-popup-foot"><AddProperty actions={actions}>+ Property</AddProperty></div>
    </Popup>
  );
}

function PropertyLine({ property: p, on, onFlip, menu }: { property: Property; on: boolean; onFlip: () => void; menu: (a: Anchor, close: () => void) => React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: p.id });
  return (
    <div ref={setNodeRef} className="notes-propline" style={{ transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined, transition }}>
      <span className="notes-grip" {...attributes} {...listeners} aria-label={`Move ${p.name}`}>⠿</span>
      <PopupButton className="notes-propname" content={menu}><i aria-hidden>{TYPE_ICONS[p.type]}</i>{p.name}</PopupButton>
      <label className="notes-switch"><input type="checkbox" checked={on} onChange={onFlip} /><span className="sr">Show {p.name}</span></label>
    </div>
  );
}

export function AddProperty({ actions, children, className, onAdded }: { actions: Actions; children: React.ReactNode; className?: string; onAdded?: (id: string) => void }) {
  return (
    <PopupButton className={className} aria-label="Add a property" content={(anchor, close) => (
      <Menu anchor={anchor} onClose={close} label="Property type" width={250} placeholder="Type of the new property"
        items={typeItems((t) => void actions.addProperty(TYPE_NAMES[t], t).then((id) => id && onAdded?.(id)))} />)}>{children}</PopupButton>
  );
}

const OPTION_COLORS: [string, string][] = [["grey", "Grey"], ["red", "Red"], ["orange", "Orange"], ["yellow", "Yellow"], ["green", "Green"], ["blue", "Blue"], ["purple", "Purple"], ["pink", "Pink"]];
const GROUPS = [["todo", "To do"], ["doing", "In progress"], ["done", "Done"]] as const;

/** Column settings: name, type, options, deletion. */
export function PropertyMenu({ anchor, onClose, property: p, actions, extra = [] }: { anchor: Anchor; onClose: () => void; property: Property; actions: Actions; extra?: Item[] }) {
  const [name, setName] = useState(p.name);
  const [step, setStep] = useState<"main" | "type" | "delete">("main");
  const rename = () => name.trim() && name !== p.name && void actions.changeProperty(p, { name: name.trim() });
  const config = (change: Property["config"]) => void actions.changeProperty(p, { config: { ...p.config, ...change } });
  const options = optionsOf(p);
  const setOption = (id: string, change: Partial<Option> | null) => config({ options: options.flatMap((o) => (o.id === id ? (change ? [{ ...o, ...change }] : []) : [o])) });
  const choice = p.type === "select" || p.type === "multi_select" || p.type === "status";
  const close = () => (rename(), onClose());
  return (
    <Popup anchor={anchor} onClose={close} label={`Column ${p.name}`} width={280} className="notes-panel">
      {step === "type" ? <MenuList placeholder="New type" onClose={() => {}} items={typeItems((t) => (setStep("main"), void (t !== p.type && actions.changeProperty(p, { type: t }))), p.type)} />
        : step === "delete" ? (
          <div className="notes-form"><p>Delete “{p.name}” and its values in every row?</p>
            <div className="notes-popup-foot"><button type="button" autoFocus onClick={() => setStep("main")}>Cancel</button><button type="button" className="danger" onClick={() => (onClose(), void actions.deleteProperty(p))}>Delete</button></div></div>
        ) : (
          <>
            <input className="notes-search" aria-label="Column name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && close()} />
            {choice && (
              <div className="notes-options">
                {options.map((o) => (
                  <div key={o.id}>
                    <OptionName option={o} onChange={(n) => setOption(o.id, { name: n })} />
                    {p.type === "status" && <select aria-label={`Group of ${o.name}`} value={o.group ?? "todo"} onChange={(e) => setOption(o.id, { group: e.target.value as Option["group"] })}>{GROUPS.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>}
                    <select aria-label={`Colour of ${o.name}`} value={o.color} onChange={(e) => setOption(o.id, { color: e.target.value })}>{OPTION_COLORS.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>
                    <button type="button" className="notes-x" aria-label={`Delete ${o.name}`} onClick={() => setOption(o.id, null)}>✕</button>
                  </div>
                ))}
                <button type="button" className="notes-addoption" onClick={() => config({ options: [...options, { ...newOption(options, `Option ${options.length + 1}`), ...(p.type === "status" ? { group: "todo" as const } : {}) }] })}>+ Option</button>
              </div>
            )}
            {p.type === "number" && <label className="notes-line">Format<select value={p.config.format ?? "number"} onChange={(e) => config({ format: e.target.value })}><option value="number">Number</option><option value="percent">Percent</option><option value="euro">Euro</option></select></label>}
            {p.type === "unique_id" && <label className="notes-line">Prefix<input defaultValue={p.config.prefix ?? ""} maxLength={10} onBlur={(e) => e.target.value !== (p.config.prefix ?? "") && config({ prefix: e.target.value.trim() })} /></label>}
            {(p.type === "relation" || p.type === "rollup" || p.type === "formula") &&
              <CalculationSettings key={p.id} property={p} columns={actions.properties()} save={config} />}
            <MenuList onClose={close} items={[
              { key: "type", label: "Type", icon: TYPE_ICONS[p.type], hint: TYPE_NAMES[p.type], stay: true, run: () => setStep("type") }, ...extra,
              { key: "delete", label: "Delete column", icon: "✕", danger: true, stay: true, run: () => setStep("delete") }]} />
          </>
        )}
    </Popup>
  );
}

const ROLLUPS: Record<Rollup, string> = { count: "Count rows", sum: "Sum", average: "Average", minimum: "Minimum", maximum: "Maximum" };

function CalculationSettings({ property: p, columns, save }: {
  property: Property; columns: Property[]; save: (config: Property["config"]) => void;
}) {
  const links = columns.filter((c) => c.type === "relation" && c.config.database);
  const link = links.find((c) => c.id === p.config.relation);
  const target = link?.config.database;
  const { data: databases, error: databasesError } = useData<RowLink[]>(p.type === "relation" ? "/notes/database-options" : null);
  const { data: targetColumns, error: columnsError } = useData<Property[]>(
    p.type === "rollup" && target ? `/notes/databases/${target}/properties` : null,
  );
  const [expression, setExpression] = useState(p.config.expression ?? "");
  if (p.type === "formula") return (
    <form className="notes-form" onSubmit={(e) => { e.preventDefault(); save({ expression }); }}>
      <label>Arithmetic formula
        <input aria-label="Arithmetic formula" value={expression} maxLength={512} placeholder="[Hours] * [Rate]" onChange={(e) => setExpression(e.target.value)} />
      </label>
      <small>Use a column name in square brackets. Supported operators are +, -, * and /.</small>
      <button type="submit">Save formula</button>
    </form>
  );
  if (p.type === "relation") return (
    <div className="notes-form">
      <label>Linked database<select aria-label="Linked database" value={p.config.database ?? ""} disabled={!databases} onChange={(e) => save({
        database: e.target.value ? Number(e.target.value) : null,
      })}>
        <option value="">Choose a database</option>
        {databases?.map((d) => <option key={d.id} value={d.id}>{d.title || "Untitled"}</option>)}
      </select></label>
      {databasesError && <p className="notes-error" role="alert">{databasesError}</p>}
    </div>
  );
  const fields = (targetColumns ?? []).filter((c) => NUMERIC.includes(c.type) && c.id !== p.id);
  const aggregate = p.config.aggregate ?? "count";
  return (
    <div className="notes-form">
      <label>Relation<select aria-label="Relation" value={link?.id ?? ""} onChange={(e) => save({
        relation: e.target.value || null, aggregate: "count", property: null,
      })}>
        <option value="">Choose a relation</option>{links.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select></label>
      {link && <>
        <label>Calculation<select aria-label="Calculation" value={aggregate} onChange={(e) => {
          const aggregate = e.target.value as Rollup;
          save({ aggregate, property: aggregate === "count" ? null : fields.find((c) => c.id === p.config.property)?.id ?? fields[0]?.id });
        }}>
          {(Object.keys(ROLLUPS) as Rollup[]).map((key) => <option key={key} value={key} disabled={key !== "count" && !fields.length}>{ROLLUPS[key]}</option>)}
        </select></label>
        {aggregate !== "count" && <label>Linked column<select aria-label="Linked column" value={p.config.property ?? ""} onChange={(e) => save({ property: e.target.value })}>
          <option value="" disabled>Choose a numeric column</option>{fields.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>}
      </>}
      {columnsError && <p className="notes-error" role="alert">{columnsError}</p>}
    </div>
  );
}

function OptionName({ option, onChange }: { option: Option; onChange: (name: string) => void }) {
  const [name, setName] = useState(option.name);
  return <input className="notes-tag" data-color={option.color} aria-label="Option name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)}
    onBlur={() => (name.trim() ? name !== option.name && onChange(name.trim()) : setName(option.name))} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />;
}

// --- views

export function ViewMenu({ anchor, onClose, db, view, actions, onPick }: { anchor: Anchor; onClose: () => void; db: Database; view: View; actions: Actions; onPick: (id: string) => void }) {
  const [name, setName] = useState(view.name);
  const save = (config: Partial<ViewConfig>) => void actions.saveView(view, { config });
  const close = () => {
    if (name.trim() && name !== view.name) void actions.saveView(view, { name: name.trim() });
    onClose();
  };
  const groups = db.properties.filter((p) => GROUPABLE.includes(p.type));
  const dates = db.properties.filter((p) => DATES.includes(p.type));
  const dated = view.type === "calendar" || view.type === "timeline";
  return (
    <Popup anchor={anchor} onClose={close} label={`View ${view.name}`} width={290} className="notes-panel">
      <input className="notes-search" aria-label="View name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && close()} />
      <label className="notes-line">Layout<select value={view.type} onChange={(e) => void actions.saveView(view, { type: e.target.value as ViewType })}>{(Object.keys(VIEW_NAMES) as ViewType[]).map((t) => <option key={t} value={t}>{VIEW_NAMES[t]}</option>)}</select></label>
      {(view.type === "table" || view.type === "board" || view.type === "list") && (
        <label className="notes-line">Group by<select value={view.config.group ?? ""} onChange={(e) => save({ group: e.target.value || null, collapsed: [] })}>
          {view.type !== "board" && <option value="">No group</option>}{groups.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>)}
      {dated && <label className="notes-line">Date<select value={view.config.date ?? dates[0]?.id ?? ""} onChange={(e) => save({ date: e.target.value })}>{dates.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      <label className="notes-line">Open pages<select value={view.config.open ?? "peek"} onChange={(e) => save({ open: e.target.value as "peek" | "page" })}><option value="peek">On the side</option><option value="page">Full page</option></select></label>
      <MenuList onClose={close} items={[
        { key: "copy", label: "Duplicate view", icon: "⧉", run: () => void actions.addView(`${view.name} (copy)`, view.type, view.config).then((id) => id && onPick(id)) },
        ...(db.views.length > 1 ? [{ key: "delete", label: "Delete view", icon: "✕", danger: true, run: () => void actions.deleteView(view) }] : []),
      ]} />
    </Popup>
  );
}

export function AddView({ db, actions, onPick }: { db: Database; actions: Actions; onPick: (id: string) => void }) {
  const add = async (type: ViewType) => {
    const group = type === "board" ? db.properties.find((p) => p.type === "status") ?? db.properties.find((p) => GROUPABLE.includes(p.type)) : undefined;
    const id = await actions.addView(VIEW_NAMES[type], type, group ? { group: group.id } : {});
    if (id) onPick(id);
  };
  return (
    <PopupButton className="notes-addview" aria-label="Add a view" content={(anchor, close) => (
      <Menu anchor={anchor} onClose={close} label="New view" width={210} items={(Object.keys(VIEW_NAMES) as ViewType[]).map((t) => ({ key: t, label: VIEW_NAMES[t], icon: VIEW_ICONS[t], run: () => void add(t) }))} />)}>+</PopupButton>
  );
}

export { Tag };
