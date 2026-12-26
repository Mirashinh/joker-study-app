import { type FormEvent, type ReactNode, type SyntheticEvent, useEffect, useState } from "react";
import { api } from "../../core/api";
import type { CardSource } from "../../core/cards";
import { useData } from "../../core/useData";
import { Button, Dialog as BaseDialog, Field, Notice, RansomTitle } from "../../ui";
import { type Deck, flatten } from "./data";

export function Page({ title, aside, wide, children }: { title: string; aside?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`cards-page ${wide ? "wide" : ""}`}>
      <header className="cards-head"><RansomTitle text={title} size="clamp(2rem, 5vw, 3.1rem)" />{aside && <div className="cards-aside">{aside}</div>}</header>
      {children}
    </div>
  );
}

/** Dialog that can open inside another: React bubbles "close", which would also close the one below. */
const keepClose = { onClose: (e: SyntheticEvent) => e.stopPropagation() };
export const Dialog = (props: Parameters<typeof BaseDialog>[0]) => (
  <div className="cards-dialog" {...keepClose}><BaseDialog {...props} /></div>
);

export const ErrorLine = ({ text }: { text: string | null | undefined }) => text ? <Notice kind="error">{text}</Notice> : null;

/** Run an action; keep its error for display and block a second click. */
export function useTask() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { run, error, busy, clear: () => setError(null) };
}

export function Source({ source }: { source: CardSource | null }) {
  return source && <a className="cards-source" href={`#${source.href}`}>Source: {source.title}</a>;
}

/** Pick a normal deck, or create one on the spot. `auto` takes the first if the remembered one is gone. */
export function DeckPicker({ value, onChange, label = "Deck", auto }: { value: number | null; onChange: (id: number) => void; label?: string; auto?: boolean }) {
  const { data, error, reload } = useData<Deck[]>("/cards/decks");
  const [creating, setCreating] = useState(false);
  const decks = flatten(data ?? []).filter((d) => !d.filtered);
  const known = decks.some((d) => d.id === value), first = decks[0]?.id;
  useEffect(() => { if (auto && data && !known && first) onChange(first); }, [auto, data, known, first, onChange]);
  return (
    <div className="cards-picker">
      <Field label={label}>
        <select className="input" value={known ? value! : ""} onChange={(e) => onChange(Number(e.target.value))}>
          {!known && <option value="" disabled>{decks.length ? "Choose a deck" : "No deck"}</option>}
          {decks.map((d) => <option key={d.id} value={d.id}>{d.full_name.replaceAll("::", " › ")}</option>)}
        </select>
      </Field>
      <Button small look="quiet" onClick={() => setCreating(true)}>+ Deck</Button>
      <ErrorLine text={error} />
      <NewDeck open={creating} onClose={() => setCreating(false)} onDone={async (id) => { await reload(); onChange(id); }} />
    </div>
  );
}

export function NewDeck({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (id: number) => unknown }) {
  const [name, setName] = useState("");
  const task = useTask();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation(); // this form can sit inside a card's form
    if (await task.run(async () => onDone((await api.post<{ id: number }>("/cards/decks", { name })).id))) {
      setName("");
      onClose();
    }
  };
  return (
    <Dialog open={open} title="New deck" onClose={onClose}>
      <form onSubmit={submit} className="cards-form">
        <Field label="Name"><input className="input" autoFocus required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} placeholder="Linear algebra" /></Field>
        <p className="muted">To put a deck inside another: “Algebra::Chapter 1”.</p>
        <ErrorLine text={task.error} />
        <div className="actions"><Button type="submit" disabled={task.busy}>Create</Button></div>
      </form>
    </Dialog>
  );
}

export function Confirm({ open, title, children, yes, onYes, onClose }:
  { open: boolean; title: string; children: ReactNode; yes: string; onYes: () => Promise<unknown>; onClose: () => void }) {
  const task = useTask();
  return (
    <Dialog open={open} title={title} onClose={onClose}>
      <div className="cards-form">
        <div>{children}</div>
        <ErrorLine text={task.error} />
        <div className="actions">
          <Button disabled={task.busy} onClick={async () => { if (await task.run(onYes)) onClose(); }}>{yes}</Button>
          <Button look="quiet" onClick={onClose}>Keep</Button>
        </div>
      </div>
    </Dialog>
  );
}

