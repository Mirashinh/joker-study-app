import { describe, expect, it } from "vitest";
import { reviewAction } from "./keys";

const key = (key: string, code = "", mods = {}) => ({ key, code, ctrlKey: false, metaKey: false, altKey: false, ...mods });

describe("review shortcuts, as in Anki", () => {
  it("shows the answer with space or enter, then answers Good", () => {
    expect(reviewAction(key(" "), false)).toEqual({ do: "reveal" });
    expect(reviewAction(key("Enter"), false)).toEqual({ do: "reveal" });
    expect(reviewAction(key(" "), true)).toEqual({ do: "rate", rating: 3 });
  });
  it("rates from 1 to 4 only when the answer is visible", () => {
    expect(reviewAction(key("2", "Digit2"), true)).toEqual({ do: "rate", rating: 2 });
    expect(reviewAction(key("2", "Digit2"), false)).toBeNull();
  });
  it("understands unshifted digits on an AZERTY keyboard", () => {
    expect(reviewAction(key("&", "Digit1"), true)).toEqual({ do: "rate", rating: 1 });
    expect(reviewAction(key("'", "Digit4"), true)).toEqual({ do: "rate", rating: 4 });
  });
  it("does not confuse ! and @ on a QWERTY keyboard with 1 and 2", () => {
    expect(reviewAction(key("!", "Digit1"), true)).toEqual({ do: "bulk", action: "suspend_note" });
    expect(reviewAction(key("@", "Digit2"), true)).toEqual({ do: "bulk", action: "suspend" });
  });
  it("buries, marks, edits, undoes", () => {
    expect(reviewAction(key("-"), false)).toEqual({ do: "bulk", action: "bury" });
    expect(reviewAction(key("="), false)).toEqual({ do: "bulk", action: "bury_note" });
    expect(reviewAction(key("*"), false)).toEqual({ do: "mark" });
    expect(reviewAction(key("e"), false)).toEqual({ do: "edit" });
    expect(reviewAction(key("z"), false)).toEqual({ do: "undo" });
    expect(reviewAction(key("z", "KeyZ", { metaKey: true }), false)).toEqual({ do: "undo" });
  });
  it("flags with ctrl and a digit, and leaves other shortcuts to the browser", () => {
    expect(reviewAction(key("3", "Digit3", { ctrlKey: true }), false)).toEqual({ do: "flag", flag: 3 });
    expect(reviewAction(key("1", "Digit1", { metaKey: true }), true)).toBeNull();
    expect(reviewAction(key("r", "KeyR", { metaKey: true }), true)).toBeNull();
  });
});
