import { useState } from "react";
import { api } from "../../core/api";
import { Button, Notice, Panel } from "../../ui";
import { plural, to } from "./data";
import { ErrorLine, Page, useTask } from "./parts";

interface Summary {
  found: number; new: number; updated: number; duplicate: number;
  skipped: { why: string; count: number; examples: string[] }[];
  added: { notes: number; cards: number; decks: number; media: number };
}

export function Import() {
  const [file, setFile] = useState<File | null>(null);
  const [scheduling, setScheduling] = useState(true);
  const [result, setResult] = useState<Summary | null>(null);
  const [over, setOver] = useState(false);
  const task = useTask();
  const choose = (f?: File) => { if (f) { setFile(f); setResult(null); task.clear(); } };
  const send = () => task.run(async () => {
    const form = new FormData();
    form.append("file", file!);
    form.append("scheduling", String(scheduling));
    setResult(null);
    setResult(await api.upload<Summary>("/cards/import", form));
    setFile(null);
  });
  return (
    <Page title="Import">
      <Panel flat className="cards-sheet">
        <div className="cards-form">
          <p>In Anki: <b>File › Export</b>, then “Anki Deck Package (.apkg)”. Tick scheduling information to keep your progress.</p>
          <div className={`cards-drop ${over ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); choose(e.dataTransfer.files[0]); }}>
            <p>{file ? <b>{file.name}</b> : "Drop an .apkg file here"}</p>
            <label className="btn quiet">Choose a file<input type="file" accept=".apkg,.colpkg" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} /></label>
          </div>
          <label className="cards-check"><input type="checkbox" checked={scheduling} onChange={(e) => setScheduling(e.target.checked)} /> Keep my progress and the options</label>
          <p className="muted">Your current cards stay in place: a whole collection (.colpkg) is added, it replaces nothing.</p>
          <ErrorLine text={task.error} />
          <div className="actions"><Button disabled={!file || task.busy} onClick={send}>{task.busy ? "Importing…" : "Import"}</Button></div>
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
