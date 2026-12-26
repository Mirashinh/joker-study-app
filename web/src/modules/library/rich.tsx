import katex from "katex";
import "katex/dist/katex.min.css";
import { type ReactNode, useMemo } from "react";

/** Small subset of Markdown, enough for the model's answers. Everything becomes React text, never HTML. */
export type Inline = string | { kind: "math"; text: string; block: boolean } | { kind: "bold" | "em" | "code"; text: string } | { kind: "cite"; n: number };
export type Block = { kind: "title" | "text"; text: string } | { kind: "list"; ordered: boolean; items: string[] };

const TOKEN = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^\s$](?:[^$\n]*[^\s$])?)\$(?!\d)|\*\*(.+?)\*\*|\*([^\s*][^*\n]*)\*|`([^`]+)`|\[P(\d+)\]/g;

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    at = m.index + m[0].length;
    const [, a, b, c, d, bold, em, code, cite] = m;
    if (cite) out.push({ kind: "cite", n: Number(cite) });
    else if (bold) out.push({ kind: "bold", text: bold });
    else if (em) out.push({ kind: "em", text: em });
    else if (code) out.push({ kind: "code", text: code });
    else out.push({ kind: "math", text: (a ?? b ?? c ?? d ?? "").trim(), block: a !== undefined || b !== undefined });
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

export function blocks(source: string): Block[] {
  const out: Block[] = [];
  for (const chunk of source.split(/(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\])/)) {
    if (/^(\$\$|\\\[)/.test(chunk)) {
      out.push({ kind: "text", text: chunk });
      continue;
    }
    let open = false;
    for (const line of chunk.split("\n")) {
      const title = /^#{1,6}\s+(.+)/.exec(line);
      const item = /^\s*(?:([-*•])|\d{1,3}[.)])\s+(.+)/.exec(line);
      const last = out.at(-1);
      if (!line.trim()) open = false;
      else if (title) out.push({ kind: "title", text: title[1]! });
      else if (item) {
        if (last?.kind === "list" && last.ordered === !item[1]) last.items.push(item[2]!);
        else out.push({ kind: "list", ordered: !item[1], items: [item[2]!] });
      } else if (open && last?.kind === "text") last.text += `\n${line}`;
      else out.push({ kind: "text", text: line.trim() });
      open = !!line.trim() && !title && !item;
    }
  }
  return out;
}

function Formula({ text, block }: { text: string; block: boolean }) {
  // KaTeX escapes its input and `trust: false` forbids links and HTML
  const html = useMemo(() => katex.renderToString(text, { displayMode: block, throwOnError: false, trust: false }), [text, block]);
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Rich({ text, cite }: { text: string; cite: (n: number, key: string) => ReactNode }) {
  const parsed = useMemo(() => blocks(text), [text]);
  const line = (s: string, at: string) => inline(s).map((t, i) => {
    const key = `${at}-${i}`;
    if (typeof t === "string") return t;
    if (t.kind === "cite") return cite(t.n, key);
    if (t.kind === "math") return <Formula key={key} text={t.text} block={t.block} />;
    const Tag = ({ bold: "strong", em: "em", code: "code" } as const)[t.kind];
    return <Tag key={key}>{t.kind === "code" ? t.text : inline(t.text).map((x, j) =>
      typeof x === "string" ? x : x.kind === "math" ? <Formula key={j} text={x.text} block={false} /> : x.kind === "cite" ? cite(x.n, `${key}-${j}`) : x.text)}</Tag>;
  });
  return (
    <div className="library-rich">
      {parsed.map((b, i) => {
        if (b.kind === "list") {
          const List = b.ordered ? "ol" : "ul";
          return <List key={i}>{b.items.map((t, j) => <li key={j}>{line(t, `${i}-${j}`)}</li>)}</List>;
        }
        const Tag = b.kind === "title" ? "h3" : "p";
        return <Tag key={i}>{line(b.text, `${i}`)}</Tag>;
      })}
    </div>
  );
}
