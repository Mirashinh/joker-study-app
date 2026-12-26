import { describe, expect, it } from "vitest";
import { blocks, inline } from "./rich";

describe("chat text", () => {
  it("recognises formulas, bold and citations", () => {
    expect(inline("Si $Ax = 0$, **alors** [P2].")).toEqual([
      "Si ", { kind: "math", text: "Ax = 0", block: false }, ", ", { kind: "bold", text: "alors" }, " ", { kind: "cite", n: 2 }, "."]);
    expect(inline(String.raw`Voici \(x\) et \[y\]`)).toEqual([
      "Voici ", { kind: "math", text: "x", block: false }, " et ", { kind: "math", text: "y", block: true }]);
  });
  it("leaves prices and ordinary brackets alone", () => {
    expect(inline("5 $ et 6 $")).toEqual(["5 $ et 6 $"]);
    expect(inline("le vecteur [1, 2]")).toEqual(["le vecteur [1, 2]"]);
  });
  it("separates headings, lists and paragraphs", () => {
    expect(blocks("## Titre\n\nUn\ndeux\n- a\n- b\n1. c")).toEqual([
      { kind: "title", text: "Titre" }, { kind: "text", text: "Un\ndeux" },
      { kind: "list", ordered: false, items: ["a", "b"] }, { kind: "list", ordered: true, items: ["c"] }]);
  });
  it("keeps a multi-line formula in one block", () => {
    expect(blocks("Avant\n$$\n\na\n$$\naprès")).toEqual([
      { kind: "text", text: "Avant" }, { kind: "text", text: "$$\n\na\n$$" }, { kind: "text", text: "après" }]);
  });
  it("never creates a tag from the text", () => {
    expect(inline("<img src=x onerror=alert(1)>")).toEqual(["<img src=x onerror=alert(1)>"]);
  });
});
