import { useState } from "react";
import { useData } from "../../core/useData";
import { navigate } from "../../core/router";
import { Button, Dialog, Notice, RansomTitle } from "../../ui";
import { showMoment } from "./database/dates";
import { PageIcon } from "./EmojiPicker";
import { erasePage, restorePage } from "./store";
import { pageHref, type PageRef, titleOf } from "./types";

type Trashed = PageRef & { trashed_at: string; inside: number };
const inside = (n: number) => (n ? ` and ${n} page${n === 1 ? "" : "s"} inside` : "");

export function Trash() {
  const { data, error, reload } = useData<Trashed[]>("/notes/trash");
  const [asked, setAsked] = useState<Trashed[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = async (fn: () => Promise<unknown>) => {
    setProblem(null);
    try {
      await fn();
    } catch (e) {
      setProblem((e as Error).message);
    }
    await reload();
  };
  const erase = (list: Trashed[]) => attempt(async () => {
    setAsked(null);
    for (const p of list) await erasePage(p.id);
  });
  return (
    <div className="notes-home">
      <header className="notes-banner">
        <RansomTitle text="Trash" size="clamp(2.2rem, 5vw, 3.6rem)" />
        {!!data?.length && <div className="actions"><Button look="quiet" onClick={() => setAsked(data)}>Delete all</Button></div>}
      </header>
      {(error || problem) && <Notice kind="error">{error ?? problem}</Notice>}
      {data?.length === 0 && <p className="notes-empty">The trash is empty.</p>}
      <ul className="notes-trash">
        {data?.map((p) => (
          <li key={p.id}>
            <a href={`#${pageHref(p.id)}`}><PageIcon icon={p.icon} kind={p.kind} /><span><b>{titleOf(p)}</b><small>{showMoment(p.trashed_at)}{inside(p.inside)}</small></span></a>
            <Button small onClick={() => attempt(async () => (await restorePage(p.id), navigate(pageHref(p.id))))}>Restore</Button>
            <Button small look="quiet" onClick={() => setAsked([p])}>Delete</Button>
          </li>
        ))}
      </ul>
      <Dialog open={!!asked} title="Delete forever?" onClose={() => setAsked(null)}>
        {asked && (
          <>
            <p>{asked.length === 1 ? <>“{titleOf(asked[0]!)}”{inside(asked[0]!.inside)}</> : `${asked.length} pages and their content`}: the text and history can no longer be recovered, except from an app backup.</p>
            <div className="actions"><Button onClick={() => erase(asked)}>Delete</Button><Button look="quiet" autoFocus onClick={() => setAsked(null)}>Cancel</Button></div>
          </>
        )}
      </Dialog>
    </div>
  );
}
