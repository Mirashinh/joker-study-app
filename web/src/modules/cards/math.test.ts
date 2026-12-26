import { expect, it } from "vitest";
import { renderMath } from "./math";

it("renders formulas as MathML, with no font or script to load", async () => {
  const out = await renderMath("Aire : \\(a &lt; b^2\\) et \\[\\frac{1}{2}\\]");
  expect(out).toContain("<math");
  expect(out).toContain("display=\"block\"");
  expect(out).toContain("&lt;");
  expect(out.startsWith("Aire : ")).toBe(true);
});
it("accepts a cloze, a line break and chemistry in a formula", async () => {
  const out = await renderMath('\\(x + <span class="cloze">[...]</span><br>y\\) \\(\\ce{H2O}\\)');
  expect(out).not.toContain("cloze");
  expect(out.match(/<math/g)).toHaveLength(2);
  expect(out).not.toContain("mathcolor=\"#cc0000\"");
});
it("leaves scripts, plain text and unclosed formulas alone", async () => {
  for (const html of ["<script>const r = /\\(a\\)/;</script>", "f(x) [1]", "\\(a", "<style>a::after{content:'\\(x\\)'}</style>"])
    expect(await renderMath(html)).toBe(html);
});
it("keeps a wrong formula readable", async () => {
  expect(await renderMath("\\(\\frac{1}\\)")).toContain("\\frac{1}");
});
