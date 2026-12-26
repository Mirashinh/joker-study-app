import { describe, expect, it } from "vitest";
import { docHref, folderHref, parse } from "./address";

describe("adresses", () => {
  it("makes the round trip", () => {
    expect(parse([])).toEqual({ kind: "folder", id: null });
    expect(parse(["folder", "3"])).toEqual({ kind: "folder", id: 3 });
    expect(parse(["doc", "12"])).toEqual({ kind: "doc", id: 12 });
    expect(parse(["doc", "12", "p", "34"])).toEqual({ kind: "doc", id: 12, page: 34 });
    expect(parse(["doc", "12", "p", "34", "s", "5-90"])).toEqual({ kind: "doc", id: 12, page: 34, range: [5, 90] });
    expect(docHref(12, 34, [5, 90])).toBe("/library/doc/12/p/34/s/5-90");
    expect(docHref(12)).toBe("/library/doc/12");
    expect(folderHref(null)).toBe("/library");
    expect(folderHref(3)).toBe("/library/folder/3");
  });
  it("sends an unreadable address back to the root", () => {
    for (const p of [["doc"], ["doc", "x"], ["folder", "-1"], ["autre"], ["doc", "1.5"]]) expect(parse(p)).toEqual({ kind: "folder", id: null });
    expect(parse(["doc", "2", "p", "x"])).toEqual({ kind: "doc", id: 2 });
    expect(parse(["doc", "2", "p", "3", "s", "9-4"])).toEqual({ kind: "doc", id: 2, page: 3 });
  });
});
