import { describe, expect, it } from "vitest";
import { addMonths, daysBetween, monthGrid, showDate } from "./dates";
import { type Filter, type Property, type Row, type View } from "./model";
import { bars, groupRows, matches, propertyMap, regroup, rowsFor, sortRows, testsFor, textOf, valuesFromFilter } from "./query";

const NOW = "2026-12-26"; // Saturday
const options = [{ id: "a", name: "Easy", color: "green" }, { id: "b", name: "Dur", color: "red" }];
const P: Property[] = [
  { id: "txt", name: "Text", type: "text", config: {} }, { id: "num", name: "Note", type: "number", config: {} },
  { id: "sel", name: "Niveau", type: "select", config: { options } }, { id: "many", name: "Tags", type: "multi_select", config: { options } },
  { id: "date", name: "Date", type: "date", config: {} }, { id: "box", name: "Fait", type: "checkbox", config: {} },
  { id: "made", name: "Créé", type: "created_time", config: {} }, { id: "no", name: "N°", type: "unique_id", config: { prefix: "EX" } }];
const props = propertyMap(P);
let n = 0;
const row = (title: string, values: Record<string, unknown> = {}): Row => ({
  id: ++n, title, props: values, icon: null, cover: null, serial: n, created_at: "2026-12-20T10:00:00+00:00", updated_at: "2026-12-26T10:00:00+00:00" });
const rule = (prop: string, test: string, value?: unknown): Filter => ({ op: "and", rules: [{ prop, test, value }] });
const ok = (r: Row, f: Filter) => matches(r, f, props, NOW);

describe("filtres", () => {
  it.each([
    [row("Été", {}), rule("title", "contains", "ETE"), true],
    [row("x", { txt: "Bonjour" }), rule("txt", "starts", "bon"), true],
    [row("x", { txt: "Bonjour" }), rule("txt", "ends", "bon"), false],
    [row("x"), rule("txt", "is_not", "a"), true],
    [row("x"), rule("txt", "not_contains", "a"), true],
    [row("x", { txt: "" }), rule("txt", "empty"), true],
    [row("x", { num: 0 }), rule("num", "empty"), false],
    [row("x", { num: 0 }), rule("num", "eq", 0), true],
    [row("x"), rule("num", "lt", 5), false],
    [row("x"), rule("num", "neq", 5), true],
    [row("x", { num: 5.5 }), rule("num", "gte", "5.5"), true],
    [row("x", { sel: "a" }), rule("sel", "is", "a"), true],
    [row("x", { sel: "supprimée" }), rule("sel", "empty"), true],
    [row("x"), rule("sel", "is_not", "a"), true],
    [row("x", { many: ["a", "b"] }), rule("many", "has", "b"), true],
    [row("x"), rule("many", "has_not", "b"), true],
    [row("x"), rule("box", "unchecked"), true],
    [row("x", { box: true }), rule("box", "checked"), true],
    [row("x", { date: { start: "2026-12-24", end: "2026-12-28" } }), rule("date", "today"), true],
    [row("x", { date: { start: "2026-12-24", end: "2026-12-28" } }), rule("date", "is", "2026-12-27"), true],
    [row("x", { date: { start: "2026-12-25T23:30", end: null } }), rule("date", "past"), true],
    [row("x", { date: { start: "2026-12-21", end: null } }), rule("date", "week"), true],
    [row("x", { date: { start: "2026-12-28", end: null } }), rule("date", "week"), false],
    [row("x", { date: { start: "2026-12-31", end: null } }), rule("date", "month"), true],
    [row("x", { date: { start: "2027-01-01", end: null } }), rule("date", "month"), false],
    [row("x", { date: { start: "2027-01-02", end: null } }), rule("date", "next7"), true],
    [row("x"), rule("date", "before", "2030-01-01"), false],
    [row("x"), rule("made", "before", "2026-12-21"), true],
  ])("%#", (r, f, expected) => expect(ok(r, f)).toBe(expected));

  it("combines nested groups", () => {
    const f: Filter = { op: "and", rules: [{ prop: "box", test: "unchecked" }, { op: "or", rules: [
      { prop: "num", test: "gt", value: 10 }, { op: "and", rules: [{ prop: "sel", test: "is", value: "b" }, { prop: "txt", test: "not_empty" }] }] }] };
    expect(ok(row("x", { num: 11 }), f)).toBe(true);
    expect(ok(row("x", { sel: "b", txt: "y" }), f)).toBe(true);
    expect(ok(row("x", { sel: "b" }), f)).toBe(false);
    expect(ok(row("x", { num: 11, box: true }), f)).toBe(false);
  });

  it("ignores an incomplete rule or a deleted column", () => {
    expect(ok(row("x"), rule("num", "gt"))).toBe(true);
    expect(ok(row("x"), rule("disparue", "is", "a"))).toBe(true);
    expect(ok(row("x"), { op: "or", rules: [{ prop: "disparue", test: "is", value: 1 }, { prop: "box", test: "checked" }] })).toBe(false);
    expect(ok(row("x"), { op: "or", rules: [] })).toBe(true);
  });

  it("offers conditions for each type", () => {
    for (const p of P) expect(testsFor(p.type).length).toBeGreaterThan(1);
  });

  it("prefills a row created in a filtered view, which stays visible", () => {
    const f: Filter = { op: "and", rules: [{ prop: "sel", test: "is", value: "b" }, { prop: "box", test: "checked" }, { prop: "many", test: "has", value: "a" },
      { prop: "date", test: "is", value: "2027-01-01" }, { prop: "num", test: "gt", value: 3 }] };
    expect(valuesFromFilter(f, props)).toEqual({ sel: "b", box: true, many: ["a"], date: { start: "2027-01-01", end: null } });
    expect(valuesFromFilter({ ...f, op: "or" }, props)).toEqual({});
  });
});

describe("tris", () => {
  const titles = (rows: Row[]) => rows.map((r) => r.title).join("");
  it("follows the option order and puts empties last both ways", () => {
    const rows = [row("v"), row("b", { sel: "b" }), row("a", { sel: "a" })];
    expect(titles(sortRows(rows, [{ prop: "sel", dir: "asc" }], props))).toBe("abv");
    expect(titles(sortRows(rows, [{ prop: "sel", dir: "desc" }], props))).toBe("bav");
  });
  it("sorts numbers, accented texts and dates", () => {
    const by = (prop: string, values: unknown[]) => sortRows(values.map((v) => row(String(typeof v === "object" ? (v as { start: string }).start : v), { [prop]: v })), [{ prop, dir: "asc" }], props).map((r) => r.title);
    expect(by("num", [10, 9, -1])).toEqual(["-1", "9", "10"]);
    expect(by("txt", ["zoé", "Éric", "eva", "Cours 10", "Cours 2"])).toEqual(["Cours 2", "Cours 10", "Éric", "eva", "zoé"]);
    expect(by("date", [{ start: "2027-01-01" }, { start: "2026-12-31T23:00" }])).toEqual(["2026-12-31T23:00", "2027-01-01"]);
  });
  it("breaks ties with the next sort, then the original order", () => {
    const rows = [row("1", { num: 1, box: true }), row("2", { num: 1 }), row("3", { num: 0 }), row("4", { num: 1 })];
    expect(titles(sortRows(rows, [{ prop: "num", dir: "desc" }, { prop: "box", dir: "asc" }], props))).toBe("2413");
  });
});

describe("groupes", () => {
  const rows = [row("1", { sel: "b", many: ["a", "b"] }), row("2"), row("3", { sel: "a", many: ["b"], box: true })];
  const shape = (p: Property) => groupRows(rows, p).map((g) => `${g.name}:${g.rows.map((r) => r.title).join("")}`);
  it("files every row", () => {
    expect(shape(P[2]!)).toEqual(["No niveau:2", "Easy:3", "Dur:1"]);
    expect(shape(P[3]!)).toEqual(["No tags:2", "Easy:1", "Dur:13"]);
    expect(shape(P[5]!)).toEqual(["No:12", "Yes:3"]);
  });
  it("gives the value of a moved card", () => {
    expect(regroup(rows[0]!, P[2]!, "b", "a")).toBe("a");
    expect(regroup(rows[0]!, P[2]!, "b", null)).toBeNull();
    expect(regroup(rows[0]!, P[3]!, "a", "b")).toEqual(["b"]);
    expect(regroup(rows[2]!, P[3]!, "b", "a")).toEqual(["a"]);
    expect(regroup(rows[2]!, P[3]!, "b", null)).toBeNull();
    expect(regroup(rows[2]!, P[5]!, "true", "false")).toBeNull();
  });
});

describe("full view", () => {
  it("filters, searches and sorts 2,000 rows quickly", () => {
    const rows = Array.from({ length: 2000 }, (_, i) => row(`Line ${i}`, { num: i % 97, sel: i % 2 ? "a" : "b", txt: "Théorème" }));
    const view: View = { id: "v", name: "", type: "table", config: { filter: rule("sel", "is", "a"), sorts: [{ prop: "num", dir: "desc" }] } };
    const start = performance.now();
    const out = rowsFor(rows, view, P, "theor easy", NOW);
    expect(performance.now() - start).toBeLessThan(300);
    expect(out).toHaveLength(1000);
    expect(out[0]!.props.num).toBe(96);
  });
  it("displays each type", () => {
    const r = row("x", { num: 1234.5, sel: "a", many: ["a", "b"], box: true, date: { start: "2027-01-05T09:30", end: "2027-01-06" } });
    expect(P.slice(1, 6).map((p) => textOf(r, p).replace(/\s/g, " "))).toEqual(["1,234.5", "Easy", "Easy, Dur", "5 Jan 2027 09:30 → 6 Jan 2027", "Yes"]);
    expect(textOf(r, P[7]!)).toBe(`EX-${r.serial}`);
  });
});

describe("dates", () => {
  it("draws months from Monday to Sunday", () => {
    const grid = monthGrid("2027-02-10");
    expect(grid.map((w) => w[0])).toEqual(["2027-02-01", "2027-02-08", "2027-02-15", "2027-02-22"]);
    expect(monthGrid("2026-12-26").at(-1)!.at(-1)).toBe("2027-01-03");
  });
  it("handles clock changes and month ends", () => {
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2);
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-01");
    expect(showDate({ start: "2026-12-26" })).toBe("26 Dec 2026");
  });
  it("stacks bars on free lanes", () => {
    const d = (start: string, end: string | null = null) => row(start, { date: { start, end } });
    const found = bars([d("2026-12-01", "2026-12-05"), d("2026-12-03"), d("2026-12-06"), d("2027-02-01"), row("vide")], P[4]!, "2026-12-01", "2026-12-31");
    expect(found.map((b) => [b.start, b.lane])).toEqual([["2026-12-01", 0], ["2026-12-03", 1], ["2026-12-06", 0]]);
  });
});
