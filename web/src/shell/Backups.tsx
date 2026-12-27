import { useState } from "react";
import { api } from "../core/api";
import { useData } from "../core/useData";
import { Button, Dialog, Notice, Panel, RansomTitle } from "../ui";

interface Archive { name: string; created_at: string; reason: string; size: number }
interface Status {
  folder: string; local: Archive[]; verified_at: string | null; error: string | null;
  drive: { state: "ok" | "absent" | "error" | "disabled"; error: string | null; folder: string | null; archives: Archive[] };
}
type Source = "local" | "drive";

const REASONS: Record<string, string> = {
  auto: "automatique", manuelle: "manuelle", "avant-migration": "before an update", "avant-restauration": "before a restore",
};
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "full", timeStyle: "short" });
const size = (n: number) => (n < 1e6 ? `${Math.ceil(n / 1e3)} ko` : `${(n / 1e6).toFixed(1)} MB`);

export function Backups({ onChange }: { onChange: () => void }) {
  const { data, error, reload } = useData<Status>("/backups");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [chosen, setChosen] = useState<{ archive: Archive; source: Source } | null>(null);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      setMessage({ kind: "ok", text: await fn() });
    } catch (e) {
      setMessage({ kind: "error", text: (e as Error).message });
    }
    setBusy(false);
    await reload();
    onChange();
  };
  const restore = async () => {
    const { archive, source } = chosen!;
    setChosen(null);
    await run(async () => {
      const r = await api.post<{ previous: string; restart: boolean }>("/backups/restore", { name: archive.name, source });
      return `Data restored. The previous data is kept in “${r.previous}”.${r.restart ? " Close, then restart the app." : ""}`;
    });
  };

  return (
    <div className="page">
      <RansomTitle text="Backups" />
      <p className="muted">A copy is made every day and before each important change. The app keeps 7 days, 4 weeks and 6 months.</p>
      {error && <Notice kind="error">{error}</Notice>}
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
      <div><Button disabled={busy} onClick={() => run(async () => {
        await api.post("/backups");
        return "Backup made and verified.";
      })}>{busy ? "In progress…" : "Back up now"}</Button></div>
      {data && (
        <div className="cols">
          <Panel tag="On this Mac">
            <p className="muted">{data.folder}</p>
            <p className="muted">{data.verified_at ? `Restore verified ${when(data.verified_at)}` : "Restore not verified yet"}</p>
            <List archives={data.local} busy={busy} choose={(archive) => setChosen({ archive, source: "local" })} />
          </Panel>
          {data.drive.state !== "disabled" && <Panel tag="Google Drive" tone={data.drive.state === "ok" ? "paper" : "ink"}>
            {data.drive.state === "absent" && <p>Google Drive is not installed on this Mac. Install “Google Drive for desktop” and sign in: the copy will then happen by itself.</p>}
            {data.drive.state === "error" && <p>{data.drive.error ?? "The latest backup is not in Google Drive yet."}</p>}
            {data.drive.state === "ok" && <p className="muted">Copied to the Drive folder. The Google Drive icon shows when the upload is done.</p>}
            <List archives={data.drive.archives} busy={busy} choose={(archive) => setChosen({ archive, source: "drive" })} />
          </Panel>}
        </div>
      )}
      <Dialog open={!!chosen} title="Restore?" onClose={() => setChosen(null)}>
        <p>All the app's data will go back to the state of <strong>{chosen && when(chosen.archive.created_at)}</strong>. The current data is backed up first.</p>
        <div className="actions"><Button onClick={restore}>Restore</Button><Button look="dark" onClick={() => setChosen(null)}>Cancel</Button></div>
      </Dialog>
    </div>
  );
}

function List({ archives, busy, choose }: { archives: Archive[]; busy: boolean; choose: (a: Archive) => void }) {
  return (
    <ul className="rows">
      {archives.map((a) => (
        <li key={a.name}>
          <div><strong>{when(a.created_at)}</strong><br /><span className="muted">{REASONS[a.reason] ?? a.reason}, {size(a.size)}</span></div>
          <Button small look="dark" disabled={busy} onClick={() => choose(a)}>Restore</Button>
        </li>
      ))}
    </ul>
  );
}
