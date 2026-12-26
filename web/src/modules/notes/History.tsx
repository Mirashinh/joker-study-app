import { lazy, Suspense, useEffect, useState } from "react";
import { api } from "../../core/api";
import { useData } from "../../core/useData";
import { Button, Notice } from "../../ui";
import { showMoment } from "./database/dates";
import type { PageSaver } from "./saver";
import { announce, showName } from "./store";
import { type Page, type StoredBlock, titleOf } from "./types";

const Editor = lazy(() => import("./editor/Editor"));

/** Versions kept automatically: all of them for 7 days, then one per day. */
export function History({ page, saver, onClose, onRestored }: { page: Page; saver: PageSaver; onClose: () => void; onRestored: () => void }) {
  const { data, error } = useData<{ id: number; at: string; title: string; size: number }[]>(`/notes/pages/${page.id}/versions`);
  const [chosen, setChosen] = useState<number | null>(null);
  const [version, setVersion] = useState<{ id: number; title: string; content: StoredBlock[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const shown = chosen ?? data?.[0]?.id ?? null;
  useEffect(() => {
    if (shown === null) return;
    let live = true;
    api.get<{ id: number; title: string; content: StoredBlock[] }>(`/notes/versions/${shown}`).then((v) => live && setVersion(v), (e: Error) => setProblem(e.message));
    return () => void (live = false);
  }, [shown]);
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, [onClose]);
  const restore = async () => {
    try {
      await saver.flush();
      if (saver.busy) throw new Error("Your latest text is not saved yet: wait for the app to respond, then try again.");
      const { rev } = await api.post<{ rev: number }>(`/notes/versions/${shown}/restore`);
      showName(page.id, { title: version!.title });
      announce({ kind: "page", id: page.id, rev });
      onRestored();
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  return (
    <div className="notes-history" role="dialog" aria-label="Page history" aria-modal="true">
      <div className="notes-history-list">
        <div className="tag">History</div>
        {data?.length === 0 && <p>No earlier version. A copy is kept every 10 minutes of editing, and before each large deletion.</p>}
        <ul className="menu">{data?.map((v) => <li key={v.id}><button type="button" aria-pressed={v.id === shown} onClick={() => setChosen(v.id)}>{showMoment(v.at)}</button></li>)}</ul>
        <div className="actions">
          {version && <Button small onClick={restore}>Restore</Button>}
          <Button small look="quiet" autoFocus onClick={onClose}>Close</Button>
        </div>
      </div>
      <div className="notes-history-text">
        {(error || problem) && <Notice kind="error">{error ?? problem}</Notice>}
        {version && (
          <div className="notes-page">
            <h1 className="notes-oldtitle">{titleOf(version)}</h1>
            <Suspense fallback={<p className="notes-loading">Loading…</p>}><Editor key={version.id} pageId={page.id} initial={version.content} readOnly onOpenPage={() => {}} /></Suspense>
          </div>
        )}
      </div>
    </div>
  );
}
