import { useState, useSyncExternalStore } from "react";
import { api } from "../../core/api";
import { Button, Notice, Panel } from "../../ui";
import { plural, to } from "./data";
import { ErrorLine, Page } from "./parts";

interface Summary {
  found: number; new: number; updated: number; duplicate: number;
  skipped: { why: string; count: number; examples: string[] }[];
  added: { notes: number; cards: number; decks: number; media: number };
}

type ImportState = { busy: boolean; result: Summary | null; error: string | null };
let state: ImportState = { busy: false, result: null, error: null };
const listeners = new Set<() => void>();

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function update(next: ImportState) {
  state = next;
  listeners.forEach((fn) => fn());
}

async function importDeck(file: File, scheduling: boolean) {
  if (state.busy) return;
  update({ busy: true, result: null, error: null });
  const form = new FormData();
  form.append("file", file);
  form.append("scheduling", String(scheduling));
  try {
    const result = await api.upload<Summary>("/cards/import", form);
    update({ busy: false, result, error: null });
  } catch (e) {
    update({ busy: false, result: null, error: (e as Error).message });
  }
}

export function Import() {
  const [file, setFile] = useState<File | null>(null);
  const [scheduling, setScheduling] = useState(true);
  const [over, setOver] = useState(false);
  const { busy, result, error } = useSyncExternalStore(subscribe, () => state);
  const choose = (f?: File) => {
    if (!f || busy) return;
    setFile(f);
    update({ busy: false, result: null, error: null });
  };
  const send = () => {
    if (!file || busy) return;
    void importDeck(file, scheduling).then(() => {
      if (state.result) setFile((current) => current === file ? null : current);
    });
  };
  return (
    <Page title="Import">
      <Panel flat className="cards-sheet">
        <div className="cards-form">
          <p>In Anki: <b>File › Export</b>, then “Anki Deck Package (.apkg)”. Tick scheduling information to keep your progress.</p>
          <div className={`cards-drop ${over ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); choose(e.dataTransfer.files[0]); }}>
            <p>{file ? <b>{file.name}</b> : "Drop an .apkg file here"}</p>
            <label className="btn quiet">Choose a file<input type="file" accept=".apkg,.colpkg" disabled={busy} onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} /></label>
          </div>
          <label className="cards-check"><input type="checkbox" disabled={busy} checked={scheduling} onChange={(e) => setScheduling(e.target.checked)} /> Keep my progress and the options</label>
          <p className="muted">Your current cards stay in place: a whole collection (.colpkg) is added, it replaces nothing.</p>
          <ErrorLine text={error} />
          {busy && <Notice>Import in progress. You can use Focus, Library and Notes in the meantime.</Notice>}
          <div className="actions"><Button disabled={!file || busy} onClick={send}>{busy ? "Importing…" : "Import"}</Button></div>
        </div>
      </Panel>
      {result && (
        <div ref={(el) => el?.scrollIntoView({ block: "nearest" })} role="status"><Panel tag="Import finished" className="cards-result">
          <dl className="cards-tiles">
            {([["Cards added", result.added.cards], ["New notes", result.new], ["Notes updated", result.updated], ["Already there", result.duplicate], ["Decks created", result.added.decks], ["Media added", result.added.media]] as const)
              .map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v.toLocaleString("en-GB")}</dd></div>)}
          </dl>
          {result.skipped.map((s) => <Notice key={s.why}>{plural(s.count, "note skipped", "notes skipped")}. {s.why}: {s.examples.slice(0, 3).join("; ")}{s.count > 3 && "…"}</Notice>)}
          <div className="actions"><a className="btn main" href={to()}>View decks</a></div>
        </Panel></div>
      )}
    </Page>
  );
}
