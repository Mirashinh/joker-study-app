import { useEffect, useState } from "react";
import { RansomTitle } from "../../ui";
import { docHref } from "./address";
import { dropped, type Import, importFiles, imports, progress } from "./data";

/** Accept PDFs or folders dropped anywhere, and show import progress. */
export function Drop({ folder }: { folder: number | null }) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const enter = (e: DragEvent) => files(e) && (depth++, setOver(true));
    const leave = (e: DragEvent) => files(e) && --depth <= 0 && ((depth = 0), setOver(false));
    const hover = (e: DragEvent) => files(e) && e.preventDefault();
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      void dropped(e.dataTransfer!).then((all) => importFiles(all, folder));
    };
    const on = { dragenter: enter, dragleave: leave, dragover: hover, drop };
    for (const [k, fn] of Object.entries(on)) addEventListener(k, fn as EventListener);
    return () => Object.entries(on).forEach(([k, fn]) => removeEventListener(k, fn as EventListener));
  }, [folder]);
  return (
    <>
      {over && <div className="library-drop" aria-hidden><RansomTitle text="Drop it" as="div" size="clamp(3rem, 9vw, 6.5rem)" /><p>PDFs or whole folders</p></div>}
      <Tray />
    </>
  );
}

function Tray() {
  const list = imports.use();
  const { reading } = progress.use();
  const [small, setSmall] = useState(false);
  if (!list.length) return null;
  const state = (i: Import) => {
    const live = i.doc && reading.find((r) => r.id === i.doc!.id);
    return live ? { text: `Reading ${live.done} of ${live.pages}`, value: live.done / live.pages }
      : { waiting: { text: "Waiting" }, sending: { text: "Copying" }, done: { text: "Ready" }, known: { text: "Already in your library" }, error: { text: i.error! } }[i.state] as { text: string; value?: number };
  };
  const busy = list.filter((i) => i.state === "waiting" || i.state === "sending" || (i.doc && reading.some((r) => r.id === i.doc!.id))).length;
  const bad = list.filter((i) => i.state === "error").length;
  return (
    <section className="library-tray" aria-label="Import">
      <header>
        <button aria-expanded={!small} onClick={() => setSmall(!small)}>
          {busy ? `Import: ${list.length - busy} of ${list.length}` : "Import finished"}{bad > 0 && `, ${bad} refused`}</button>
        {!busy && <button aria-label="Close" onClick={() => imports.set([])}>✕</button>}
      </header>
      <p className="sr" role="status">{busy ? "" : "Import finished"}</p>
      {!small && (
        <ul>
          {list.map((i) => {
            const s = state(i);
            return (
              <li key={i.key} className={i.state}>
                {i.doc ? <a href={`#${docHref(i.doc.id)}`}>{i.name}</a> : <strong>{i.name}</strong>}
                <span>{s.text}</span>
                {s.value !== undefined && <progress max={1} value={s.value} aria-label={`Reading ${i.name}`} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
