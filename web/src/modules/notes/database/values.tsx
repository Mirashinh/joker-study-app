import { mediaUrl } from "../../../core/session";
import { useState } from "react";
import { useData } from "../../../core/useData";
import { pageHref } from "../types";
import { type Anchor, type Item, MenuList, Popup } from "../popup";
import { uploadFile } from "../store";
import { localDay, showDate } from "./dates";
import { type DateValue, type FileValue, type Option, type Property, type Row, type RowLink } from "./model";
import { optionsOf, textOf, valueOf } from "./query";

export const Tag = ({ option }: { option: Option }) => <span className="notes-tag" data-color={option.color} data-group={option.group}>{option.name}</span>;

/** Value of a cell, read-only. */
export function Value({ row, property: p }: { row: Row; property: Property }) {
  const v = valueOf(row, p);
  if (p.type === "checkbox") return <span className="notes-check" data-on={v === true || undefined} role="img" aria-label={v ? "Checked" : "Unchecked"}>{v ? "✓" : ""}</span>;
  if (v === undefined) return null;
  if (p.type === "select" || p.type === "status") return <Tag option={optionsOf(p).find((o) => o.id === v)!} />;
  if (p.type === "multi_select") return <>{(v as string[]).map((id) => <Tag key={id} option={optionsOf(p).find((o) => o.id === id)!} />)}</>;
  if (p.type === "relation") return <>{(row.relations?.[p.id] ?? []).map((r) =>
    <a key={r.id} className="notes-filelink" href={`#${pageHref(r.id)}`} onClick={(e) => e.stopPropagation()}>{r.title || "Untitled"}</a>)}</>;
  if (p.type === "files") return <>{(v as FileValue[]).map((f) => <a key={f.url} className="notes-filelink" href={mediaUrl(f.url)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{f.name}</a>)}</>;
  if (p.type === "url" || p.type === "email" || p.type === "phone") {
    const text = String(v);
    const href = p.type === "email" ? `mailto:${text}` : p.type === "phone" ? `tel:${text}` : /^https?:/i.test(text) ? text : `https://${text}`;
    return <a href={href} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>{text}</a>;
  }
  return <span className={p.type === "number" ? "notes-number" : undefined}>{textOf(row, p)}</span>;
}

const NEW_COLORS = ["blue", "green", "orange", "purple", "pink", "yellow", "red", "grey"];
export const newOption = (options: Option[], name: string): Option =>
  ({ id: `o${crypto.randomUUID().slice(0, 10)}`, name, color: NEW_COLORS[options.length % NEW_COLORS.length]! });

interface EditorProps {
  property: Property;
  value: unknown;
  anchor: Anchor;
  /** First character typed on the cell, which replaces the value. */
  start?: string;
  onSave: (value: unknown) => void;
  /** Create an option, then give it to the cell. */
  onOption: (option: Option, value: unknown) => void;
  onClose: () => void;
}

/** Enter a value in a panel placed on the cell. */
export function ValueEditor(props: EditorProps) {
  const { property: p, anchor, onClose } = props;
  if (p.type === "relation") return <Popup anchor={anchor} onClose={onClose} label={p.name} width={290}><RelationEditor {...props} /></Popup>;
  if (p.type === "date") return <Popup anchor={anchor} onClose={onClose} label={p.name} width={270}><DateForm {...props} /></Popup>;
  if (p.type === "files") return <Popup anchor={anchor} onClose={onClose} label={p.name} width={280}><FilesForm {...props} /></Popup>;
  if (p.type === "select" || p.type === "status" || p.type === "multi_select") return <Popup anchor={anchor} onClose={onClose} label={p.name} width={250}><Choices {...props} /></Popup>;
  return <TextForm {...props} />;
}

function RelationEditor({ property, value, onSave, onClose }: EditorProps) {
  const target = property.config.database;
  const { data: rows, error } = useData<RowLink[]>(target ? `/notes/databases/${target}/rows` : null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<number[]>(Array.isArray(value) ? value as number[] : []);
  if (!target) return <p className="notes-form">Choose a database in the column settings.</p>;
  if (error) return <p className="notes-error" role="alert">{error}</p>;
  const found = rows?.filter((r) => (r.title || "Untitled").toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  return (
    <form className="notes-form" onSubmit={(e) => {
      e.preventDefault();
      onSave(selected.filter((id) => rows?.some((r) => r.id === id)));
      onClose();
    }}>
      <input autoFocus value={query} placeholder="Find a row" aria-label="Find a row" onChange={(e) => setQuery(e.target.value)} />
      <div className="notes-relation-choices">
        {found.slice(0, 50).map((r) => <label key={r.id}>
          <input type="checkbox" checked={selected.includes(r.id)} onChange={(e) => setSelected(
            e.target.checked ? [...selected, r.id] : selected.filter((id) => id !== r.id),
          )} />{r.title || "Untitled"}
        </label>)}
        {rows && !found.length && <p>No matching rows.</p>}
      </div>
      <div className="notes-popup-foot">
        <button type="button" onClick={() => (onSave(null), onClose())}>Clear</button>
        <button type="submit" disabled={!rows}>{selected.length ? `Save ${selected.length}` : "Save"}</button>
      </div>
    </form>
  );
}

function Choices({ property: p, value, onSave, onOption, onClose }: EditorProps) {
  const many = p.type === "multi_select";
  const [picked, setPicked] = useState<string[]>(Array.isArray(value) ? value as string[] : value ? [value as string] : []);
  const save = (ids: string[]) => {
    setPicked(ids);
    onSave(many ? (ids.length ? ids : null) : ids[0] ?? null);
  };
  const options = optionsOf(p);
  const items: Item[] = [
    ...options.map((o) => ({ key: o.id, label: <Tag option={o} />, text: o.name, checked: picked.includes(o.id), stay: many,
      run: () => save(many ? (picked.includes(o.id) ? picked.filter((i) => i !== o.id) : [...picked, o.id]) : [o.id]) })),
    ...(picked.length ? [{ key: "none", label: "Clear", icon: "✕", stay: false, run: () => save([]) }] : []),
  ];
  return <MenuList items={items} onClose={onClose} placeholder={p.type === "status" ? "Choose" : "Choose or create"} onCreate={(name) =>
    options.some((o) => o.name.toLowerCase() === name.toLowerCase()) ? null : {
      key: "new", label: <>Create <Tag option={newOption(options, name)} /></>, icon: "+", stay: many, run: () => {
        const option = newOption(options, name);
        const ids = many ? [...picked, option.id] : [option.id];
        setPicked(ids);
        onOption(option, many ? ids : option.id);
      } }} />;
}

function TextForm({ property: p, value, anchor, start, onSave, onClose }: EditorProps) {
  const [text, setText] = useState(start ?? (value === undefined ? "" : String(value)));
  const [bad, setBad] = useState(false);
  const done = () => {
    const clean = text.trim();
    if (p.type !== "number") onSave(clean ? text : null);
    else {
      const n = Number(clean.replace(/[\s\u202f]/g, "").replace(",", "."));
      if (clean && !Number.isFinite(n)) return setBad(true);
      onSave(clean ? n : null);
    }
    onClose();
  };
  const common = {
    value: text, autoFocus: true, "aria-label": p.name, "aria-invalid": bad || undefined,
    onFocus: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => e.target.type !== "email" && e.target.setSelectionRange(text.length, text.length),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => (setText(e.target.value), setBad(false)),
    onKeyDown: (e: React.KeyboardEvent) => {
      if ((e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) || e.key === "Tab") {
        e.preventDefault();
        done();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    },
  };
  // The panel covers the cell; clicking outside saves, Escape cancels.
  const over = { ...anchor, bottom: anchor.top - 6 };
  return (
    <Popup anchor={over} onClose={done} label={p.name} width={Math.max(220, anchor.right - anchor.left)} className="notes-cellbox">
      {p.type === "text" ? <textarea rows={p.id === "title" ? 1 : 3} {...common} /> : <input type={p.type === "url" ? "url" : p.type === "email" ? "email" : p.type === "phone" ? "tel" : "text"} inputMode={p.type === "number" ? "decimal" : undefined} {...common} />}
      {bad && <p className="notes-error" role="alert">Write a number, for example 12.5.</p>}
    </Popup>
  );
}

function DateForm({ value, onSave, onClose }: EditorProps) {
  const v = value as DateValue | undefined;
  const [time, setTime] = useState(!!v && v.start.length > 10);
  const [start, setStart] = useState(v?.start ?? localDay(new Date()));
  const [end, setEnd] = useState<string | null>(v?.end ?? null);
  const fit = (s: string, on: boolean) => (on ? (s.length > 10 ? s.slice(0, 16) : `${s}T09:00`) : s.slice(0, 10));
  const wrong = !!end && fit(end, time) < fit(start, time);
  const save = () => {
    if (!start || wrong) return;
    onSave({ start: fit(start, time), end: end ? fit(end, time) : null });
    onClose();
  };
  const type = time ? "datetime-local" : "date";
  return (
    <form className="notes-form" onSubmit={(e) => (e.preventDefault(), save())}>
      <label>Start<input autoFocus type={type} value={fit(start, time)} onChange={(e) => e.target.value && setStart(e.target.value)} /></label>
      <label className="notes-switch"><input type="checkbox" checked={end !== null} onChange={(e) => setEnd(e.target.checked ? start : null)} />End date</label>
      {end !== null && <label>End<input type={type} value={fit(end, time)} onChange={(e) => e.target.value && setEnd(e.target.value)} /></label>}
      <label className="notes-switch"><input type="checkbox" checked={time} onChange={(e) => setTime(e.target.checked)} />With time</label>
      {wrong && <p className="notes-error" role="alert">The end is before the start.</p>}
      <div className="notes-popup-foot">
        <button type="button" onClick={() => (onSave(null), onClose())}>Clear</button>
        <button type="submit" disabled={wrong}>Confirm {!wrong && <small>{showDate({ start: fit(start, time), end: end && fit(end, time) })}</small>}</button>
      </div>
    </form>
  );
}

function FilesForm({ value, onSave }: EditorProps) {
  const [files, setFiles] = useState<FileValue[]>((value as FileValue[] | undefined) ?? []);
  const [error, setError] = useState<string | null>(null);
  const save = (next: FileValue[]) => {
    setFiles(next);
    onSave(next.length ? next : null);
  };
  const add = async (list: FileList | null) => {
    try {
      const sent: FileValue[] = [];
      for (const f of list ?? []) sent.push(await uploadFile(f));
      save([...files, ...sent.map(({ name, url }) => ({ name, url }))]);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="notes-form">
      {files.map((f, i) => <div key={`${f.url}${i}`} className="notes-fileitem"><a href={mediaUrl(f.url)} target="_blank" rel="noreferrer">{f.name}</a><button type="button" aria-label={`Remove ${f.name}`} onClick={() => save(files.filter((_, n) => n !== i))}>✕</button></div>)}
      {error && <p className="notes-error" role="alert">{error}</p>}
      <div className="notes-popup-foot"><label className="notes-file">Add a file<input type="file" multiple data-first onChange={(e) => add(e.target.files)} /></label></div>
    </div>
  );
}
