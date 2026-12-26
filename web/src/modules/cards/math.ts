/** \( \) and \[ \] formulas of a card, rendered before display. MathML needs no external font. */
const PARTS = /<(script|style|textarea)\b[\s\S]*?<\/\1\s*>|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/gi;
const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", nbsp: " ", quot: '"', "#39": "'" };

const toText = (html: string) =>
  html.replace(/<br\s*\/?>|<\/div>/gi, "\n").replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&(lt|gt|amp|nbsp|quot|#39);/g, (_, name: string) => ENTITIES[name]!).trim();

export async function renderMath(html: string): Promise<string> {
  if (!html.includes("\\(") && !html.includes("\\[")) return html;
  const [{ default: katex }] = await Promise.all([import("katex"), import("katex/contrib/mhchem")]);
  return html.replace(PARTS, (whole, _tag, inline?: string, block?: string) => {
    const tex = inline ?? block;
    return tex === undefined ? whole : katex.renderToString(toText(tex), {
      output: "mathml", displayMode: block !== undefined, throwOnError: false, strict: "ignore", trust: false });
  });
}
