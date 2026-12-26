import { expect, it } from "vitest";
import { cardDocument, inlineMedia, outerDocument } from "./frame";

it("leaves no network access", () => {
  for (const html of [outerDocument, cardDocument({ html: "x", css: "", ord: 0, answer: false })]) {
    const policy = /Content-Security-Policy" content="([^"]+)"/.exec(html)![1]!;
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("form-action 'none'");
    expect(policy).toContain("frame-src 'none'");
    expect(policy).not.toMatch(/https?:|\*|'self'/);
  }
});
it("gives the card the page it expects from Anki", () => {
  const html = cardDocument({ html: "<i>q</i>", css: ".card{color:red}", ord: 1, answer: true });
  expect(html).toContain('<body class="card card2">');
  expect(html).toContain('<div id="qa"><i>q</i></div>');
  expect(html.indexOf("imageOcclusion")).toBeLessThan(html.indexOf('id="qa"'));
});
it("does not let a deck's style close its tag", () => {
  expect(cardDocument({ html: "", css: "</style><script>x()</script>", ord: 0, answer: false })).not.toContain("</style><script>x()");
});

const load = async (name: string) => (name.startsWith("absent") ? null : `data:x,${name}`);
it("replaces each media file with its content", async () => {
  expect(await inlineMedia(`<img alt="a" src="é t&amp;1.png"><img src=b.png><audio src='c%20d.mp3'></audio>`, load))
    .toBe(`<img alt="a" src="data:x,é t&amp;1.png"><img src="data:x,b.png"><audio src="data:x,c d.mp3"></audio>`);
  expect(await inlineMedia(`@font-face{src:url("_f.woff2")}.a{background:url(_b.png)}`, load))
    .toBe(`@font-face{src:url("data:x,_f.woff2")}.a{background:url("data:x,_b.png")}`);
});
it("leaves outside addresses, blocked later, and never asks for a path", async () => {
  const asked: string[] = [];
  const spy = async (n: string) => { asked.push(n); return null; };
  const html = `<img src="https://e.org/x.png"><img src="//e.org/x"><img src="data:image/png;base64,AA"><img src="../../api/x"><img src="/api/x"><a href="cours.pdf">x</a><div data-shape="rect"></div>`;
  expect(await inlineMedia(html, spy)).toBe(html);
  expect(asked).toEqual([]);
  expect(await inlineMedia(`<img src="absent.png">`, spy)).toBe(`<img src="absent.png">`);
});
