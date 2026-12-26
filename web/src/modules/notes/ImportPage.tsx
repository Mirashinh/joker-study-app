import { useRef, useState } from "react";
import { api } from "../../core/api";
import { Button, Notice, Panel, RansomTitle } from "../../ui";
import { loadTree } from "./store";
import { pageHref } from "./types";

interface Report {
  id: number;
  pages: number;
  files: number;
  ignored: number;
  issue_count: number;
  issues: { path: string; kind: string; line: number; text: string }[];
}
type Sent = { path: string; file: File };

/** Read a dropped folder, subfolders included. */
async function readDrop(items: DataTransferItemList): Promise<Sent[]> {
  const out: Sent[] = [];
  const walk = async (entry: FileSystemEntry, base: string): Promise<void> => {
    const path = base + entry.name;
    if (entry.isFile) {
      out.push({ path, file: await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no)) });
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
      if (!some.length) return;
      for (const e of some) await walk(e, `${path}/`);
    }
  };
  // Entries must be taken before any await: the list empties afterwards.
  const entries = [...items].flatMap((i) => i.webkitGetAsEntry() ?? []);
  for (const e of entries) await walk(e, "");
  return out;
}

export function ImportPage() {
  const [state, setState] = useState<{ busy?: string; error?: string; report?: Report; over?: boolean }>({});
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const send = async (read: () => Promise<Sent[]> | Sent[]) => {
    setState({ busy: "Reading files…" });
    try {
      const sent = await read();
      setState({ busy: `Converting ${sent.length} file${sent.length === 1 ? "" : "s"}…` });
      const form = new FormData();
      form.append("paths", JSON.stringify(sent.map((s) => s.path)));
      for (const s of sent) form.append("files", s.file, s.file.name);
      const report = await api.upload<Report>("/notes/import", form);
      setState({ report });
      await loadTree();
    } catch (e) {
      setState({ error: (e as Error).message });
    }
  };
  const chosen = (list: FileList | null) => list?.length && send(() => [...list].map((file) => ({ path: file.webkitRelativePath || file.name, file })));
  const { report } = state;
  return (
    <div className="notes-home">
      <header className="notes-banner"><RansomTitle text="Import" size="clamp(2.2rem, 5vw, 3.6rem)" /></header>
      <div className="notes-dropzone" data-over={state.over || undefined}
        onDragOver={(e) => (e.preventDefault(), !state.over && setState({ ...state, over: true }))} onDragLeave={() => setState({ ...state, over: false })}
        onDrop={(e) => {
          e.preventDefault();
          const sent = readDrop(e.dataTransfer.items);
          void send(() => sent);
        }}>
        <p><b>Drop an Obsidian folder or .md files here</b></p>
        <p>The originals are not modified. Images and links between notes are kept.</p>
        <div className="actions">
          <Button disabled={!!state.busy} onClick={() => folder.current?.click()}>Choose a folder</Button>
          <Button look="quiet" disabled={!!state.busy} onClick={() => files.current?.click()}>Choose files</Button>
        </div>
        <input ref={files} type="file" multiple hidden onChange={(e) => (chosen(e.target.files), (e.target.value = ""))} />
        <input ref={(el) => (el?.setAttribute("webkitdirectory", ""), void (folder.current = el))} type="file" multiple hidden onChange={(e) => (chosen(e.target.files), (e.target.value = ""))} />
      </div>
      {state.busy && <Notice>{state.busy}</Notice>}
      {state.error && <Notice kind="error">{state.error}</Notice>}
      {report && (
        <Panel flat tag="Result">
          <p><b>{report.pages}</b> note{report.pages === 1 ? "" : "s"} and <b>{report.files}</b> attached file{report.files === 1 ? "" : "s"} imported.
            {report.ignored > 0 && ` ${report.ignored} settings file${report.ignored === 1 ? "" : "s"} ignored.`}</p>
          {report.issue_count === 0 ? <p>Everything was converted.</p> : (
            <>
              <p>{report.issue_count} point{report.issue_count === 1 ? "" : "s"} to check. {report.pages > 1 && "The details stay in the created page."}</p>
              <div className="notes-tablebox"><table><thead><tr><th>File</th><th>Line</th><th>Type</th><th>Text kept</th></tr></thead><tbody>
                {report.issues.slice(0, 100).map((i, n) => <tr key={n}><td>{i.path}</td><td>{i.line || ""}</td><td>{i.kind}</td><td><code>{i.text}</code></td></tr>)}
              </tbody></table></div>
            </>
          )}
          <div className="actions"><Button onClick={() => void (location.hash = pageHref(report.id))}>Open</Button></div>
        </Panel>
      )}
    </div>
  );
}
