import { addDays, addMonths, localDay, monday, showDate, showMoment, today } from "./dates";
import { AUTOMATIC, type DateValue, type FileValue, type Filter, NUMERIC, type Option, type Property, type PropertyType, type Row, type Rule, type Sort, TITLE, type View } from "./model";

const plainText = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export const optionsOf = (p: Property): Option[] => p.config.options ?? [];
export const isFilter = (r: Rule | Filter): r is Filter => "rules" in r;

/** Raw value; undefined if the cell is empty or its option no longer exists. */
export function valueOf(row: Row, p: Property): unknown {
  if (p.id === TITLE.id) return row.title || undefined;
  if (p.type === "created_time") return row.created_at;
  if (p.type === "edited_time") return row.updated_at;
  if (p.type === "unique_id") return row.serial;
  const v = row.props[p.id];
  if (p.type === "select" || p.type === "status") return optionsOf(p).some((o) => o.id === v) ? v : undefined;
  if (p.type === "multi_select") {
    const kept = Array.isArray(v) ? v.filter((id) => optionsOf(p).some((o) => o.id === id)) : [];
    return kept.length ? kept : undefined;
  }
  return v === "" || v === null || (Array.isArray(v) && !v.length) ? undefined : v;
}

export const showSerial = (p: Property, serial: number) => (p.config.prefix ? `${p.config.prefix}-${serial}` : String(serial));

export function showNumber(p: Property, n: number): string {
  const text = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 6 }).format(n);
  return p.config.format === "percent" ? `${text} %` : p.config.format === "euro" ? `${text} €` : text;
}

/** Displayed text, also used by the database search. */
export function textOf(row: Row, p: Property): string {
  const v = valueOf(row, p);
  if (v === undefined) return "";
  const name = (id: unknown) => optionsOf(p).find((o) => o.id === id)?.name ?? "";
  switch (p.type) {
    case "select": case "status": return name(v);
    case "multi_select": return (v as string[]).map(name).join(", ");
    case "date": return showDate(v as DateValue);
    case "created_time": case "edited_time": return showMoment(v as string);
    case "unique_id": return showSerial(p, v as number);
    case "formula": case "rollup": case "number": return showNumber(p, v as number);
    case "checkbox": return v ? "Yes" : "";
    case "files": return (v as FileValue[]).map((f) => f.name).join(", ");
    case "relation": return (row.relations?.[p.id] ?? []).map((r) => r.title || "Untitled").join(", ");
    default: return String(v);
  }
}

// --- filters

export interface Test {
  id: string;
  label: string;
  /** What must be entered: nothing, a text, a number, an option, a day. */
  needs: "nothing" | "text" | "number" | "option" | "day";
}

const EMPTY: Test[] = [{ id: "empty", label: "is empty", needs: "nothing" }, { id: "not_empty", label: "is not empty", needs: "nothing" }];
const TEXT: Test[] = [
  { id: "contains", label: "contains", needs: "text" }, { id: "not_contains", label: "does not contain", needs: "text" },
  { id: "is", label: "is", needs: "text" }, { id: "is_not", label: "is not", needs: "text" },
  { id: "starts", label: "starts with", needs: "text" }, { id: "ends", label: "ends with", needs: "text" }, ...EMPTY];
const NUMBER: Test[] = [
  { id: "eq", label: "=", needs: "number" }, { id: "neq", label: "≠", needs: "number" }, { id: "gt", label: ">", needs: "number" },
  { id: "gte", label: "≥", needs: "number" }, { id: "lt", label: "<", needs: "number" }, { id: "lte", label: "≤", needs: "number" }, ...EMPTY];
const CHOICE: Test[] = [{ id: "is", label: "is", needs: "option" }, { id: "is_not", label: "is not", needs: "option" }, ...EMPTY];
const MANY: Test[] = [{ id: "has", label: "contains", needs: "option" }, { id: "has_not", label: "does not contain", needs: "option" }, ...EMPTY];
const DATE: Test[] = [
  { id: "is", label: "is on", needs: "day" }, { id: "before", label: "is before", needs: "day" }, { id: "after", label: "is after", needs: "day" },
  { id: "until", label: "is on or before", needs: "day" }, { id: "from", label: "is on or after", needs: "day" },
  { id: "today", label: "is today", needs: "nothing" }, { id: "past", label: "is past", needs: "nothing" },
  { id: "week", label: "is this week", needs: "nothing" }, { id: "month", label: "is this month", needs: "nothing" },
  { id: "next7", label: "is within the next 7 days", needs: "nothing" }, { id: "next30", label: "is within the next 30 days", needs: "nothing" }, ...EMPTY];
const CHECK: Test[] = [{ id: "checked", label: "is checked", needs: "nothing" }, { id: "unchecked", label: "is not checked", needs: "nothing" }];

export function testsFor(type: PropertyType): Test[] {
  switch (type) {
    case "number": case "unique_id": case "formula": case "rollup": return NUMBER;
    case "select": case "status": return CHOICE;
    case "multi_select": return MANY;
    case "date": case "created_time": case "edited_time": return DATE;
    case "checkbox": return CHECK;
    case "files": return EMPTY;
    default: return TEXT;
  }
}

/** Days covered by a date value. */
export function daysOf(p: Property, v: unknown): [string, string] | undefined {
  if (v === undefined) return undefined;
  if (p.type !== "date") {
    const day = localDay(new Date(v as string));
    return [day, day];
  }
  const { start, end } = v as DateValue;
  return [start.slice(0, 10), (end ?? start).slice(0, 10)];
}

const isUnset = (v: unknown) => v === undefined || v === null || v === "";

/** An incomplete rule, or one whose column is gone, filters nothing (undefined). */
function passes(row: Row, rule: Rule, props: Map<string, Property>, now: string): boolean | undefined {
  const p = props.get(rule.prop);
  const test = p && testsFor(p.type).find((t) => t.id === rule.test);
  if (!p || !test || (test.needs !== "nothing" && isUnset(rule.value))) return undefined;
  const v = valueOf(row, p);
  if (rule.test === "empty") return v === undefined;
  if (rule.test === "not_empty") return v !== undefined;
  if (p.type === "checkbox") return (v === true) === (rule.test === "checked");
  if (p.type === "select" || p.type === "status") return (v === rule.value) === (rule.test === "is");
  if (p.type === "multi_select") return ((v as string[] | undefined)?.includes(rule.value as string) ?? false) === (rule.test === "has");
  if (NUMERIC.includes(p.type)) {
    const n = v as number | undefined, x = Number(rule.value);
    if (rule.test === "neq") return n !== x;
    if (n === undefined) return false;
    return { eq: n === x, gt: n > x, gte: n >= x, lt: n < x, lte: n <= x }[rule.test] ?? false;
  }
  if (testsFor(p.type) === DATE) {
    const days = daysOf(p, v);
    if (!days) return false;
    const [a, b] = days, x = String(rule.value).slice(0, 10);
    const within = (from: string, to: string) => a <= to && b >= from;
    switch (rule.test) {
      case "is": return within(x, x);
      case "before": return a < x;
      case "after": return b > x;
      case "until": return a <= x;
      case "from": return b >= x;
      case "today": return within(now, now);
      case "past": return b < now;
      case "week": return within(monday(now), addDays(monday(now), 6));
      case "month": return within(`${now.slice(0, 7)}-01`, addDays(addMonths(now, 1), -1));
      case "next7": return within(now, addDays(now, 7));
      default: return within(now, addDays(now, 30));
    }
  }
  const s = plainText(p.type === "relation" ? textOf(row, p) : String(v ?? "")), x = plainText(String(rule.value));
  switch (rule.test) {
    case "contains": return s.includes(x);
    case "not_contains": return !s.includes(x);
    case "is": return s === x;
    case "is_not": return s !== x;
    case "starts": return s.startsWith(x);
    default: return s.endsWith(x);
  }
}

export function matches(row: Row, filter: Filter | undefined, props: Map<string, Property>, now = today()): boolean {
  const check = (f: Filter): boolean | undefined => {
    const results = f.rules.map((r) => (isFilter(r) ? check(r) : passes(row, r, props, now))).filter((r) => r !== undefined);
    if (!results.length) return undefined;
    return f.op === "and" ? results.every(Boolean) : results.some(Boolean);
  };
  return filter ? check(filter) ?? true : true;
}

/** Number of rules that really act. */
export const countRules = (f: Filter | undefined): number => f?.rules.reduce((n, r) => n + (isFilter(r) ? countRules(r) : 1), 0) ?? 0;

// --- sorts

/** Comparable key; undefined for an empty cell, always sorted last. */
function sortKey(row: Row, p: Property): number | string | undefined {
  const v = valueOf(row, p);
  if (p.type === "checkbox") return v ? 1 : 0;
  if (v === undefined) return undefined;
  const rank = (id: unknown) => optionsOf(p).findIndex((o) => o.id === id);
  if (p.type === "select" || p.type === "status") return rank(v);
  if (p.type === "multi_select") return Math.min(...(v as string[]).map(rank));
  if (p.type === "date") return (v as DateValue).start;
  if (p.type === "files") return (v as FileValue[]).length;
  if (p.type === "relation") return textOf(row, p);
  return v as number | string;
}

export function sortRows(rows: Row[], sorts: Sort[] | undefined, props: Map<string, Property>): Row[] {
  const active = (sorts ?? []).flatMap((s) => (props.has(s.prop) ? [{ p: props.get(s.prop)!, sign: s.dir === "desc" ? -1 : 1 }] : []));
  if (!active.length) return rows;
  const keyed = rows.map((row, i) => ({ row, i, keys: active.map(({ p }) => sortKey(row, p)) }));
  keyed.sort((a, b) => {
    for (const [n, { p, sign }] of active.entries()) {
      const x = a.keys[n], y = b.keys[n];
      if (x === y) continue;
      if (x === undefined) return 1;
      if (y === undefined) return -1;
      const order = typeof x === "number" && typeof y === "number" ? x - y
        : p.type === "date" || p.type === "created_time" || p.type === "edited_time" ? (x < y ? -1 : 1) : collator.compare(String(x), String(y));
      if (order) return order * sign;
    }
    return a.i - b.i;
  });
  return keyed.map((k) => k.row);
}

// --- groups

export interface Group {
  /** Shared value; null for empty cells. */
  id: string | null;
  name: string;
  color: string;
  rows: Row[];
}

/** A row with several tags appears in each of its groups. */
export function groupRows(rows: Row[], p: Property): Group[] {
  const groups: Group[] = p.type === "checkbox"
    ? [{ id: "false", name: "No", color: "grey", rows: [] }, { id: "true", name: "Yes", color: "green", rows: [] }]
    : [{ id: null, name: `No ${p.name.toLowerCase()}`, color: "grey", rows: [] }, ...optionsOf(p).map((o) => ({ ...o, rows: [] as Row[] }))];
  const byId = new Map(groups.map((g) => [g.id, g]));
  for (const row of rows) {
    const v = valueOf(row, p);
    const ids = p.type === "checkbox" ? [String(v === true)] : Array.isArray(v) ? (v as string[]) : [(v as string | undefined) ?? null];
    for (const id of ids) byId.get(id)?.rows.push(row);
  }
  return groups;
}

/** New value of a row dragged from group `from` to group `to`. */
export function regroup(row: Row, p: Property, from: string | null, to: string | null): unknown {
  if (p.type === "checkbox") return to === "true" ? true : null;
  if (p.type !== "multi_select") return to;
  const kept = ((valueOf(row, p) as string[] | undefined) ?? []).filter((id) => id !== from && id !== to);
  return to === null ? (from === null ? kept : kept.length ? kept : null) : [...kept, to];
}

/** Values of a row created in a filtered view: it stays visible there when the filter allows it. */
export function valuesFromFilter(filter: Filter | undefined, props: Map<string, Property>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!filter || (filter.op === "or" && filter.rules.length > 1)) return out;
  for (const r of filter.rules) {
    if (isFilter(r)) {
      Object.assign(out, valuesFromFilter(r, props));
      continue;
    }
    const type = props.get(r.prop)?.type;
    if (r.prop === TITLE.id || !type || AUTOMATIC.includes(type) || type === "relation") continue;
    if (r.test === "checked") out[r.prop] = true;
    else if (isUnset(r.value)) continue;
    else if (r.test === "is" && (type === "select" || type === "status")) out[r.prop] = r.value;
    else if (r.test === "has") out[r.prop] = [r.value];
    else if (r.test === "is" && type === "date") out[r.prop] = { start: r.value, end: null };
    else if (r.test === "eq" && type === "number") out[r.prop] = Number(r.value);
    else if (r.test === "is") out[r.prop] = r.value;
  }
  return out;
}

export const propertyMap = (properties: Property[]) => new Map([TITLE, ...properties].map((p) => [p.id, p]));

export function search(rows: Row[], query: string, properties: Property[]): Row[] {
  const words = plainText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((r) => {
    const all = plainText([r.title, ...properties.map((p) => textOf(r, p))].join("\n"));
    return words.every((w) => all.includes(w));
  });
}

export function rowsFor(rows: Row[], view: View, properties: Property[], query = "", now = today()): Row[] {
  const props = propertyMap(properties);
  return sortRows(search(rows.filter((r) => matches(r, view.config.filter, props, now)), query, properties), view.config.sorts, props);
}

export function shownProperties(view: View, properties: Property[]): Property[] {
  if (!view.config.shown) return properties;
  return view.config.shown.flatMap((id) => properties.find((p) => p.id === id) ?? []);
}

// --- calendar and timeline bars

export interface Bar {
  row: Row;
  start: string;
  end: string;
  lane: number;
}

/** Place dated rows on lanes without overlap, between two days included. */
export function bars(rows: Row[], p: Property, from: string, to: string): Bar[] {
  const found = rows.flatMap((row) => {
    const days = daysOf(p, valueOf(row, p));
    return days && days[0] <= to && days[1] >= from ? [{ row, start: days[0], end: days[1], lane: 0 }] : [];
  }).sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));
  const lanes: string[] = [];
  for (const bar of found) {
    const free = lanes.findIndex((end) => end < bar.start);
    bar.lane = free < 0 ? lanes.length : free;
    lanes[bar.lane] = bar.end;
  }
  return found;
}
