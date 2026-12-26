import katex from "katex";
import "katex/dist/katex.min.css";
import { useMemo } from "react";

const cache = new Map<string, { html: string; error: null } | { html: null; error: string }>();

/** `trust: false` (default): KaTeX escapes everything and refuses \href and \includegraphics. */
export function renderMath(source: string, block: boolean) {
  const key = `${block}:${source}`;
  let done = cache.get(key);
  if (!done) {
    try {
      done = { html: katex.renderToString(source, { displayMode: block, throwOnError: true, strict: false, maxExpand: 500 }), error: null };
    } catch (e) {
      done = { html: null, error: (e as Error).message.replace(/^KaTeX parse error: /, "") };
    }
    if (cache.size > 2000) cache.clear();
    cache.set(key, done);
  }
  return done;
}

export function useMath(source: string, block: boolean) {
  const { html, error } = useMemo(() => renderMath(source, block), [source, block]);
  const Tag = block ? "div" : "span";
  return { error, preview: html === null ? undefined : <Tag dangerouslySetInnerHTML={{ __html: html }} /> };
}
