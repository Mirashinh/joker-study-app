import player from "./player.js?raw";

/**
 * A card's HTML is not safe. It lives in two nested `sandbox="allow-scripts"` iframes: without the app's origin,
 * without network, and the first one keeps the second from leaving the page (`frame-src 'none'`).
 * An isolated page may not reach the local server: the app hands it media as `data:`.
 */
const POLICY = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src 'none'; `
  + `form-action 'none'; base-uri 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline' data:; `
  + `img-src data: blob:; media-src data: blob:; font-src data:">`;

const REFERENCE = /(\s(?:src|poster|data)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))|url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi;
const OUTSIDE = /^(?:[a-z][a-z0-9+.-]*:|[/#?.])|[/\\]/i;
const plain = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** Replace media names with their content. `load` returns a `data:` address, or null if the media is missing. */
export async function inlineMedia(text: string, load: (name: string) => Promise<string | null>): Promise<string> {
  const nameOf = (m: (string | undefined)[]) => (m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? m[7] ?? "").replaceAll("&amp;", "&");
  const names = new Set([...text.matchAll(REFERENCE)].map(nameOf).filter((n) => n && !OUTSIDE.test(n)));
  if (!names.size) return text;
  const found = new Map(await Promise.all([...names].map(async (n) => [n, await load(plain(n))] as const)));
  return text.replace(REFERENCE, (...m) => {
    const url = found.get(nameOf(m));
    if (!url) return m[0];
    return m[1] ? `${m[1]}"${url.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"` : `url("${url}")`;
  });
}

/** Message types a card is allowed to send. */
export type CardMessage =
  | { type: "ready" | "idle" }
  | { type: "key"; key: string; code: string }
  | { type: "link"; href: string }
  | { type: "typed"; text: string };

export const outerDocument = `<!doctype html>${POLICY}
<style>html,body{margin:0;height:100%;overflow:hidden}iframe{position:absolute;inset:0;width:100%;height:100%;border:0}</style>
<body><script>
let inner = null;
addEventListener("message", (e) => {
  if (e.source === parent) {
    const next = document.createElement("iframe"), old = inner;
    next.setAttribute("sandbox", "allow-scripts");
    next.title = "Carte";
    next.style.opacity = 0;
    next.onload = () => { next.style.opacity = 1; next.onload = null; old?.remove(); };
    next.srcdoc = e.data.html;
    inner = next;
    document.body.append(next);
  } else if (inner && e.source === inner.contentWindow && ["idle", "key", "link", "typed"].includes(e.data?.type))
    parent.postMessage(e.data, "*");
});
parent.postMessage({ type: "ready" }, "*");
</script>`;

const BASE_CSS = `html{background:#fff}body{margin:0;padding:1.4rem 1.2rem;overflow-wrap:break-word;line-height:1.45}
img,video{max-width:100%;height:auto}audio{max-width:100%}math{font-family:"STIX Two Math",math}
hr#answer{border:0;border-top:2px solid #d5d5da;margin:1.2rem 0}.cloze{font-weight:700;color:#1756b8}
#image-occlusion-container{position:relative;display:inline-block;max-width:100%}
#image-occlusion-container img{display:block;max-height:78vh;width:auto;margin:auto}
#image-occlusion-canvas{position:absolute;pointer-events:none}
#typeans{font:inherit;width:min(100%,28rem);box-sizing:border-box;padding:.4rem .6rem;border:2px solid #0b0b0d}
code#typeans{border:0;display:block;margin:auto}.typeGood{background:#a7f0b8}.typeBad{background:#ffb3ad}.typeMissed{background:#d5d5da}`;

export function cardDocument({ html, css, ord, answer }: { html: string; css: string; ord: number; answer: boolean }): string {
  const safe = css.replace(/<\/(?=style)/gi, "<\\/");
  const jump = answer ? `<script>addEventListener("load",()=>document.getElementById("answer")?.scrollIntoView({block:"nearest"}))</script>` : "";
  return `<!doctype html><html><head>${POLICY}<style>${BASE_CSS}</style><style>${safe}</style>`
    + `<script>${player}</script></head><body class="card card${ord + 1}"><div id="qa">${html}</div>${jump}</body></html>`;
}
