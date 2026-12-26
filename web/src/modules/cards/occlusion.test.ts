import { describe, expect, it } from "vitest";
import { fit, type Mask, parse, serialize } from "./occlusion";

const rect = (ordinal: number, over = {}): Mask => ({ ordinal, shape: "rect", left: .1, top: .2, width: .3, height: .1, ...over });

describe("Anki's native format", () => {
  it("writes one cloze per mask, with oi=1 for hide all", () => {
    expect(serialize([rect(1), rect(2, { left: 0.5 })], true)).toBe(
      "{{c1::image-occlusion:rect:left=.1:top=.2:width=.3:height=.1:oi=1}}<br>" +
      "{{c2::image-occlusion:rect:left=.5:top=.2:width=.3:height=.1:oi=1}}<br>");
    expect(serialize([rect(1)], false)).not.toContain("oi");
  });
  it("writes an ellipse with its radii", () => {
    expect(serialize([rect(1, { shape: "ellipse" })], false)).toBe(
      "{{c1::image-occlusion:ellipse:left=.1:top=.2:rx=.15:ry=.05}}<br>");
  });
  it("reads back what it writes", () => {
    const masks = [rect(1), rect(3, { shape: "ellipse" })];
    expect(parse(serialize(masks, true))).toEqual({ masks, hideAll: true });
  });
  it("keeps a mask it cannot edit as is", () => {
    const text = "{{c1::image-occlusion:polygon:left=.1:top=.1:points=.1,.1 .2,.2 .3,.1:oi=1}}<br>";
    const seen = parse(text);
    expect(seen.masks[0]!.raw).toBeTruthy();
    expect(serialize(seen.masks, true)).toBe(text);
    expect(serialize(seen.masks, false)).toBe(text.replace(":oi=1", ""));
  });
  it("keeps unknown properties of a rectangle", () => {
    const text = "{{c1::image-occlusion:rect:left=.1:top=.2:width=.3:height=.1:angle=20:fill=#ffeba2:oi=1}}<br>";
    expect(serialize(parse(text).masks, true)).toBe(text);
  });
});

it("stays inside the image", () => {
  expect(fit(rect(1, { left: -.2, top: .95 }))).toMatchObject({ left: 0, top: .9 });
  expect(fit(rect(1, { width: 3 }))).toMatchObject({ left: 0, width: 1 });
});
