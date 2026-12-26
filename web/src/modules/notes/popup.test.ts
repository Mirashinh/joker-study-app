import { describe, expect, it } from "vitest";
import { filterItems, type Item } from "./popup";

const item = (label: string, words = "", more: Partial<Item> = {}): Item => ({ key: label, label, words, run: () => {}, ...more });
const items = [item("Text", "paragraph plain"), item("Heading 1", "heading h1"), item("Heading 2", "heading h2"), item("To-do list", "to-do todo checkbox"),
  item("Table of contents", "toc table of contents"), item("Simple table", "grid"), item("Red", "color", { onlySearch: true })];
const find = (q: string) => filterItems(items, q).map((i) => i.key);

describe("search in a menu", () => {
  it("finds by name and by synonym", () => {
    expect(find("to do")).toEqual(["To-do list"]);
    expect(find("todo")).toEqual(["To-do list"]);
    expect(find("heading 2")).toEqual(["Heading 2"]);
    expect(find("h1")).toEqual(["Heading 1"]);
    expect(find("contents")).toEqual(["Table of contents"]);
  });
  it("puts names before synonyms", () => {
    expect(find("table")).toEqual(["Table of contents", "Simple table"]);
    expect(find("t").slice(0, 3)).toEqual(["Text", "To-do list", "Table of contents"]);
  });
  it("hides some items until you search", () => {
    expect(find("")).not.toContain("Red");
    expect(find("re")).toEqual(["Red"]);
  });
});
