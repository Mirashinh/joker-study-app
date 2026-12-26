import { useCallback, useEffect, useRef, useState } from "react";
import { mediaUrl } from "./data";
import { type CardMessage, cardDocument, inlineMedia, outerDocument } from "./frame";
import { renderMath } from "./math";

const MAX_MEDIA = 60 * 1024 ** 2;

/** Content of a media file. A very long video is left out: it would block the page. */
async function loadMedia(name: string): Promise<string | null> {
  const res = await fetch(mediaUrl(name)).catch(() => null);
  if (!res?.ok || Number(res.headers.get("content-length")) > MAX_MEDIA) return null;
  const blob = await res.blob();
  return new Promise((done) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => done(null);
    reader.readAsDataURL(blob);
  });
}

/** One side of a card, isolated from the app. Fills its parent's height. */
export function CardFrame({ html, css, ord, answer = false, onKey, onTyped }: {
  html: string; css: string; ord: number; answer?: boolean;
  onKey?: (key: string, code: string) => void; onTyped?: (text: string) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const handlers = useRef({ onKey, onTyped });
  useEffect(() => { handlers.current = { onKey, onTyped }; });

  const receive = useCallback((e: MessageEvent<CardMessage>) => {
    if (!frame.current || e.source !== frame.current.contentWindow) return;
    const m = e.data;
    if (m.type === "ready") setReady(true);
    else if (m.type === "idle") frame.current.blur();
    else if (m.type === "key") handlers.current.onKey?.(String(m.key), String(m.code));
    else if (m.type === "typed") handlers.current.onTyped?.(String(m.text).slice(0, 5000));
    else if (m.type === "link" && /^https?:\/\//i.test(m.href)) setLink(String(m.href).slice(0, 2000));
  }, []);
  useEffect(() => {
    addEventListener("message", receive);
    return () => removeEventListener("message", receive);
  }, [receive]);

  useEffect(() => {
    if (!ready) return;
    let live = true;
    setLink(null);
    const body = renderMath(html).catch(() => html).then((h) => inlineMedia(h, loadMedia));
    void Promise.all([body, inlineMedia(css, loadMedia)]).then(([h, style]) => {
      if (live) frame.current?.contentWindow?.postMessage({ html: cardDocument({ html: h, css: style, ord, answer }) }, "*");
    });
    return () => void (live = false);
  }, [ready, html, css, ord, answer]);

  return (
    <div className="cards-frame">
      <iframe ref={frame} sandbox="allow-scripts" srcDoc={outerDocument} title={answer ? "Answer" : "Question"} />
      {link && (
        <p className="cards-outlink">
          <a href={link} target="_blank" rel="noreferrer noopener">Open {link}</a>
          <button className="link" onClick={() => setLink(null)}>Close</button>
        </p>
      )}
    </div>
  );
}
