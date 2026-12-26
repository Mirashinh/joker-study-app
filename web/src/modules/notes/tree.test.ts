import { describe, expect, it } from "vitest";
import { ancestors, dropPlace, visibleRows } from "./tree";
import type { TreePage } from "./types";

const page = (id: number, parent_id: number | null, kind: "page" | "database" = "page"): TreePage =>
  ({ id, parent_id, kind, title: String(id), icon: null, favourite: false });
// 1 > (2 > 3), 4 ; 5 ; 6 (base)
const pages = [page(1, null), page(2, 1), page(3, 2), page(4, 1), page(5, null), page(6, null, "database")];
const all = new Set([1, 2]);
const ids = (rows: { page: TreePage; depth: number }[]) => rows.map((r) => `${r.depth}:${r.page.id}`);

describe("arbre", () => {
  it("shows open pages in order", () => {
    expect(ids(visibleRows(pages, all))).toEqual(["0:1", "1:2", "2:3", "1:4", "0:5", "0:6"]);
    expect(ids(visibleRows(pages, new Set()))).toEqual(["0:1", "0:5", "0:6"]);
  });
  it("ignores favourites from a database", () => {
    expect(ids(visibleRows([...pages, page(9, -1)], new Set()))).toEqual(["0:1", "0:5", "0:6"]);
  });
  it("goes up to the root, even if the data loops", () => {
    expect(ancestors(pages, 3)).toEqual([2, 1]);
    expect(ancestors([page(1, 2), page(2, 1)], 1)).toEqual([2, 1]);
  });
});

describe("dragging a page", () => {
  const rows = (active: number) => visibleRows(pages, all, active);
  it("files at the same level", () => {
    expect(dropPlace(rows(5), 5, 6, 0)).toMatchObject({ parent_id: null, after_id: 6 });
    expect(dropPlace(rows(6), 6, 5, 0)).toMatchObject({ parent_id: null, after_id: 1 });
  });
  it("puts first", () => {
    expect(dropPlace(rows(5), 5, 1, 0)).toEqual({ parent_id: null, after_id: null, first: true, depth: 0 });
  });
  it("nests to the right under the page above", () => {
    expect(dropPlace(rows(5), 5, 5, 1)).toMatchObject({ parent_id: 1, after_id: 4 });
    expect(dropPlace(rows(5), 5, 5, 2)).toMatchObject({ parent_id: 4, first: true });
  });
  it("moves out to the left", () => {
    expect(dropPlace(rows(4), 4, 4, -1)).toMatchObject({ parent_id: null, after_id: 1 });
  });
  it("does not enter a database", () => {
    expect(dropPlace(rows(5), 5, 6, 3)).toMatchObject({ parent_id: null, after_id: 6 });
  });
  it("cannot target its own descendants", () => {
    expect(dropPlace(rows(1), 1, 3, 1)).toBeNull();
    for (const over of rows(1)) for (const shift of [-3, 0, 3]) {
      const place = dropPlace(rows(1), 1, over.page.id, shift);
      expect([1, 2, 3, 4]).not.toContain(place?.parent_id);
    }
  });
});
