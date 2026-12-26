import { useEffect, useRef, useState } from "react";
import { api } from "../../core/api";
import { proposeCards } from "../../core/cards";
import { useData } from "../../core/useData";
import { Bubble, Button, Field, Notice, Panel, Portrait } from "../../ui";
import { plural, type Proposal, refreshInbox, remember } from "./data";
import { DeckPicker, Dialog, ErrorLine, Page, Source, useTask } from "./parts";

export function Inbox() {
  const { data, error, reload } = useData<Proposal[]>("/cards/proposals");
  const [deck, setDeck] = useState<number | null>(Number(remember.get("deck")) || null);
  const [both, setBoth] = useState(false);
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<{ text: string; rejected?: number[] } | null>(null);
  const task = useTask();
  const saving = useRef(new Map<number, Promise<boolean>>()); // last edit of each card: wait for it before accepting
  useEffect(() => { void refreshInbox().catch(() => {}); }, [data]);

  const accept = (ids: number[]) => task.run(async () => {
    if (!deck) throw new Error("First choose the deck that will receive the cards.");
    if ((await Promise.all(ids.map((id) => saving.current.get(id)))).includes(false)) throw new Error("First fix the suggestion with an error.");
    const { added } = await api.post<{ added: number }>("/cards/proposals/accept", { ids, deck_id: deck, both_ways: both });
    remember.set("deck", deck);
    setSaid({ text: `${plural(added, "note added", "notes added")} to the deck.` });
    await reload();
  });
  const reject = (ids: number[], restore = false) => task.run(async () => {
    await api.post("/cards/proposals/reject", { ids, restore });
    setSaid(restore ? null : { text: `${plural(ids.length, "suggestion dismissed", "suggestions dismissed")}.`, rejected: ids });
    await reload();
  });
  const ids = data?.map((p) => p.id) ?? [];
  return (
    <Page title="Inbox" aside={<Button onClick={() => setAsking(true)}>Suggest cards</Button>}>
      <ErrorLine text={error ?? task.error} />
      {said && <Notice kind="ok" action={said.rejected && <button className="link" onClick={() => reject(said.rejected!, true)}>Undo</button>}>{said.text}</Notice>}
      {data?.length === 0 && (
        <div className="cards-hello"><Portrait image="mascot" alt="Pip" size={130} />
          <Bubble>Nothing to review. Paste a passage from a course: the local model suggests cards, and only you decide.</Bubble></div>
      )}
      {!!data?.length && <>
        <Panel flat className="cards-accept">
          <DeckPicker auto value={deck} onChange={setDeck} label="Put in" />
          <label className="cards-check"><input type="checkbox" checked={both} onChange={(e) => setBoth(e.target.checked)} /> Also in reverse</label>
          <div className="cards-tools">
            <Button small disabled={task.busy} onClick={() => accept(ids)}>Accept all ({ids.length})</Button>
            <Button small look="quiet" disabled={task.busy} onClick={() => reject(ids)}>Dismiss all</Button>
          </div>
        </Panel>
        <ul className="cards-proposals">
          {data.map((p) => <Item key={p.id} proposal={p} busy={task.busy} track={(saved) => (saving.current.set(p.id, saved), saved)} accept={() => accept([p.id])} reject={() => reject([p.id])} />)}
        </ul>
      </>}
      <Dialog open={asking} title="Suggest cards" onClose={() => setAsking(false)}>
        {asking && <Ask done={async (n, cut) => {
          setAsking(false);
          setSaid({ text: `${n ? plural(n, "suggested card", "suggested cards") : "No new card in this passage"}.${cut ? " The text was too long: only the beginning was read." : ""}` });
          await reload();
        }} />}
      </Dialog>
    </Page>
  );
}

function Item({ proposal: p, busy, track, accept, reject }: { proposal: Proposal; busy: boolean; track: (p: Promise<boolean>) => Promise<boolean>; accept: () => Promise<unknown>; reject: () => void }) {
  const [front, setFront] = useState(p.front);
  const [back, setBack] = useState(p.back);
  const task = useTask();
  const saved = useRef({ front: p.front, back: p.back });
  const save = async () => {
    if (front === saved.current.front && back === saved.current.back) return;
    if (!front.trim() || !back.trim()) throw new Error("The question and the answer cannot be empty.");
    await api.patch(`/cards/proposals/${p.id}`, { front, back });
    saved.current = { front, back };
  };
  return (
    <li>
      <Panel flat>
        <div className="cards-form">
          <Field label="Question"><textarea className="cards-side" rows={2} maxLength={1000} value={front} onChange={(e) => setFront(e.target.value)} onBlur={() => track(task.run(save))} /></Field>
          <Field label="Answer"><textarea className="cards-side" rows={3} maxLength={1000} value={back} onChange={(e) => setBack(e.target.value)} onBlur={() => track(task.run(save))} /></Field>
          <ErrorLine text={task.error} />
          <div className="cards-tools">
            <Button small disabled={busy} onClick={async () => { if (await track(task.run(save))) await accept(); }}>Accept</Button>
            <Button small look="quiet" disabled={busy} onClick={reject}>Dismiss</Button>
            <Source source={p.source} />
          </div>
        </div>
      </Panel>
    </li>
  );
}

function Ask({ done }: { done: (n: number, truncated: boolean) => Promise<void> }) {
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [count, setCount] = useState(8);
  const task = useTask();
  return (
    <form className="cards-form" onSubmit={(e) => {
      e.preventDefault();
      void task.run(async () => {
        const r: { proposed: number; truncated?: boolean } = await proposeCards(text, { title: title.trim() || "Pasted text", href: "/cards/inbox" }, count);
        await done(r.proposed, !!r.truncated);
      });
    }}>
      <Field label="Course passage"><textarea className="input" autoFocus required rows={8} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <div className="cards-pair">
        <Field label="Source"><input className="input" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Lecture 3, page 12" /></Field>
        <Field label="Card limit"><input className="input" type="number" min={1} max={40} required value={count} onChange={(e) => setCount(e.target.valueAsNumber)} /></Field>
      </div>
      <ErrorLine text={task.error} />
      <div className="actions"><Button type="submit" disabled={task.busy}>{task.busy ? "Reading…" : "Suggest"}</Button></div>
      {task.busy && <p className="muted" role="status">The model runs on your computer: allow about a minute.</p>}
    </form>
  );
}
