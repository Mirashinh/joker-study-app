import { mediaUrl } from "../../core/session";
import { type FormEvent, useState } from "react";
import { api } from "../../core/api";
import { useSubjects } from "../../core/subjects";
import { useData } from "../../core/useData";
import { Bubble, Button, Field, Notice, Portrait } from "../../ui";
import { type Deck, flatten, go, plural, to } from "./data";
import { Confirm, Dialog, ErrorLine, NewDeck, Page, useTask } from "./parts";

export function Decks({ create, filter }: { create?: boolean; filter?: boolean }) {
  const { data, error, reload } = useData<Deck[]>("/cards/decks");
  const [open, setOpen] = useState<Deck | null>(null);
  const due = (data ?? []).reduce((n, d) => n + d.new + d.learn + d.review, 0);
  const empty = data && !flatten(data).some((d) => d.total);
  return (
    <Page title="Cards" aside={<>
      <Button onClick={() => go("new")}>+ Card</Button>
      <Button look="quiet" onClick={() => go("new-deck")}>+ Deck</Button>
      <Button look="dark" onClick={() => go("new-filtered")}>+ Filtered deck</Button>
    </>}>
      <ErrorLine text={error} />
      {data && (empty ? (
        <div className="cards-hello">
          <Portrait image="mascot" alt="Pip" size={130} />
          <Bubble>No cards yet. <a href={to("new")}>Create your first card</a> or <a href={to("import")}>import an Anki deck</a>.</Bubble>
        </div>
      ) : <p className="cards-target">{due ? <><b>{due.toLocaleString("en-GB")}</b> {due === 1 ? "card due" : "cards due"} today</> : "All done for today"}</p>)}
      {data && data.length > 0 && (
        <section className="cards-decks" aria-label="Decks">
          <div className="cards-deckhead" aria-hidden><span /><span>New</span><span>Learn</span><span>Due</span><span /></div>
          <ul>{data.map((d) => <DeckRow key={d.id} deck={d} level={0} manage={setOpen} />)}</ul>
        </section>
      )}
      <Dialog open={!!open} title={open?.name ?? ""} onClose={() => setOpen(null)}>
        {open && <Manage deck={open} done={() => { setOpen(null); void reload(); }} refresh={reload} />}
      </Dialog>
      <NewDeck open={!!create} onClose={() => create && go()} onDone={reload} />
      <Dialog open={!!filter} title="Filtered deck" onClose={() => filter && go()}>
        {filter && <FilteredForm id={0} done={() => { go(); void reload(); }} />}
      </Dialog>
    </Page>
  );
}

function DeckRow({ deck: d, level, manage }: { deck: Deck; level: number; manage: (d: Deck) => void }) {
  const [closed, setClosed] = useState(false);
  const subject = useSubjects().find((s) => s.id === d.subject_id);
  return (
    <li>
      <div className="cards-deck" style={{ paddingLeft: `${level * 1.4}rem` }}>
        {d.children.length > 0
          ? <button className="cards-fold" aria-expanded={!closed} aria-label={`Subdecks of ${d.name}`} onClick={() => setClosed(!closed)}>{closed ? "▸" : "▾"}</button>
          : <span className="cards-fold" />}
        <a href={to("review", d.id)}>
          <span className="cards-deckname">{d.name}{d.filtered && <i>filtered</i>}{subject && <i>{subject.name}</i>}</span>
        </a>
        <span className="cards-counts">
          <b className={`new ${d.new ? "" : "zero"}`} title="New"><span className="sr">New: </span>{d.new}</b>
          <b className={`learn ${d.learn ? "" : "zero"}`} title="Learning"><span className="sr">Learning: </span>{d.learn}</b>
          <b className={`review ${d.review ? "" : "zero"}`} title="Due"><span className="sr">Due: </span>{d.review}</b>
        </span>
        <button className="cards-more" aria-label={`Manage ${d.name}`} onClick={() => manage(d)}>⋯</button>
      </div>
      {!closed && d.children.length > 0 && <ul>{d.children.map((c) => <DeckRow key={c.id} deck={c} level={level + 1} manage={manage} />)}</ul>}
    </li>
  );
}

type View = "main" | "options" | "export" | "filter" | "delete";

function Manage({ deck, done, refresh }: { deck: Deck; done: () => void; refresh: () => Promise<void> }) {
  const [view, setView] = useState<View>("main");
  const [name, setName] = useState(deck.full_name);
  const [subject, setSubject] = useState(deck.subject_id);
  const subjects = useSubjects();
  const task = useTask();
  const save = (e: FormEvent) => {
    e.preventDefault();
    void task.run(async () => {
      if (name.trim() !== deck.full_name) await api.patch(`/cards/decks/${deck.id}`, { name });
      if (subject !== deck.subject_id) await api.put(`/cards/decks/${deck.id}/subject`, { subject_id: subject });
      done();
    });
  };
  const browse = () => task.run(async () => go("browse", (await api.get<{ query: string }>(`/cards/deck-query/${deck.id}`)).query));
  if (view === "options") return <Options deck={deck} done={done} />;
  if (view === "export") return <Export deck={deck} />;
  if (view === "filter") return <FilteredForm id={deck.id} done={done} />;
  return (
    <>
      <form onSubmit={save} className="cards-form">
        <Field label="Name"><input className="input" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Subject">
          <select className="input" value={subject ?? ""} onChange={(e) => setSubject(e.target.value ? Number(e.target.value) : null)}>
            <option value="">None</option>
            {subject !== null && !subjects.some((s) => s.id === subject) && <option value={subject}>Archived subject</option>}
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <ErrorLine text={task.error} />
        <div className="actions"><Button type="submit" disabled={task.busy}>Save</Button></div>
      </form>
      <ul className="cards-links">
        <li><button onClick={() => go("new", deck.filtered ? "" : deck.id)}>Add a card</button></li>
        <li><button onClick={browse}>Browse its {plural(deck.total, "card")}</button></li>
        <li><a href={to("stats", deck.id)}>Statistics</a></li>
        {deck.filtered ? <>
          <li><button onClick={() => setView("filter")}>Edit filter</button></li>
          <li><button onClick={() => task.run(async () => { await api.post(`/cards/filtered/${deck.id}/rebuild`); done(); })}>Rebuild</button></li>
          <li><button onClick={() => task.run(async () => { await api.post(`/cards/filtered/${deck.id}/empty`); done(); })}>Empty: cards go back home</button></li>
        </> : <li><button onClick={() => setView("options")}>Study options</button></li>}
        <li><button onClick={() => setView("export")}>Export as .apkg</button></li>
        <li><button className="danger" onClick={() => setView("delete")}>Delete</button></li>
      </ul>
      <Confirm open={view === "delete"} title={`Delete ${deck.name}`} yes="Delete" onClose={() => setView("main")}
        onYes={async () => { await api.delete(`/cards/decks/${deck.id}`); await refresh(); done(); }}>
        {deck.filtered
          ? <p>Its {plural(deck.total, "card")} go back to their original deck. No card is deleted.</p>
          : <p>{deck.total ? <><b>{plural(deck.total, "card")}</b> will be deleted with this deck{deck.children.length > 0 && " and its subdecks"}.</> : "This deck is empty."}</p>}
      </Confirm>
    </>
  );
}

interface Settings { preset: string; used_by: number; new_per_day: number; reviews_per_day: number; desired_retention: number; learn_steps: string; relearn_steps: string }

function Options({ deck, done }: { deck: Deck; done: () => void }) {
  const { data, error } = useData<Settings>(`/cards/decks/${deck.id}/options`);
  return data ? <OptionsForm deck={deck} initial={data} done={done} /> : <ErrorLine text={error} />;
}

function OptionsForm({ deck, initial, done }: { deck: Deck; initial: Settings; done: () => void }) {
  const [s, setS] = useState(initial);
  const [alone, setAlone] = useState(true);
  const task = useTask();
  const number = (key: "new_per_day" | "reviews_per_day", label: string) => (
    <Field label={label}><input className="input" type="number" min={0} max={9999} required value={s[key]} onChange={(e) => setS({ ...s, [key]: e.target.valueAsNumber })} /></Field>
  );
  return (
    <form className="cards-form" onSubmit={(e) => {
      e.preventDefault();
      void task.run(async () => { await api.put(`/cards/decks/${deck.id}/options`, { ...s, only_this_deck: alone }); done(); });
    }}>
      <div className="cards-pair">{number("new_per_day", "New per day")}{number("reviews_per_day", "Reviews per day")}</div>
      <Field label={`Target retention: ${Math.round(s.desired_retention * 100)} %`}>
        <input type="range" min={70} max={99} value={Math.round(s.desired_retention * 100)} onChange={(e) => setS({ ...s, desired_retention: Number(e.target.value) / 100 })} />
      </Field>
      <p className="muted">Share of cards you remember when they come back. Higher means more reviews. 90% suits almost everything.</p>
      <div className="cards-pair">
        <Field label="Learning steps"><input className="input" value={s.learn_steps} onChange={(e) => setS({ ...s, learn_steps: e.target.value })} placeholder="1m 10m" /></Field>
        <Field label="Relearning steps"><input className="input" value={s.relearn_steps} onChange={(e) => setS({ ...s, relearn_steps: e.target.value })} placeholder="10m" /></Field>
      </div>
      {s.used_by > 1 && (
        <Field label="Apply">
          <select className="input" value={alone ? "1" : ""} onChange={(e) => setAlone(!!e.target.value)}>
            <option value="1">To this deck only</option>
            <option value="">To the {s.used_by} decks sharing “{s.preset}”</option>
          </select>
        </Field>
      )}
      <ErrorLine text={task.error} />
      <div className="actions"><Button type="submit" disabled={task.busy}>Save</Button></div>
    </form>
  );
}

function Export({ deck }: { deck: Deck }) {
  const [scheduling, setScheduling] = useState(true);
  if (!deck.total) return <Notice>This deck is empty: nothing to export.</Notice>;
  return (
    <div className="cards-form">
      <p>{plural(deck.total, "card")}, with images. The file opens in Anki.</p>
      <label className="cards-check"><input type="checkbox" checked={scheduling} onChange={(e) => setScheduling(e.target.checked)} /> Keep my progress</label>
      <div className="actions"><a className="btn main" download href={mediaUrl(`/api/cards/decks/${deck.id}/export?scheduling=${scheduling}`)}>Download</a></div>
    </div>
  );
}

interface Filtered { name: string; search: string; limit: number; order: number; reschedule: boolean; orders: string[] }

function FilteredForm({ id, done }: { id: number; done: () => void }) {
  const { data, error } = useData<Filtered>(`/cards/filtered/${id}`);
  return data ? <FilteredFields id={id} initial={data} done={done} /> : <ErrorLine text={error} />;
}

function FilteredFields({ id, initial, done }: { id: number; initial: Filtered; done: () => void }) {
  const [f, setF] = useState(initial);
  const task = useTask();
  return (
    <form className="cards-form" onSubmit={(e) => {
      e.preventDefault();
      void task.run(async () => {
        await api.put(`/cards/filtered/${id}`, f);
        done();
      });
    }}>
      <p className="muted">Temporarily gathers cards from several decks, for example before an exam.</p>
      <Field label="Name"><input className="input" autoFocus required maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="January exam" /></Field>
      <Field label="Search"><input className="input" required value={f.search} onChange={(e) => setF({ ...f, search: e.target.value })} placeholder="tag:chapter3 is:due" /></Field>
      <div className="cards-pair">
        <Field label="Card limit"><input className="input" type="number" min={1} max={99999} required value={f.limit} onChange={(e) => setF({ ...f, limit: e.target.valueAsNumber })} /></Field>
        <Field label="Order"><select className="input" value={f.order} onChange={(e) => setF({ ...f, order: Number(e.target.value) })}>{f.orders.map((o, i) => <option key={o} value={i}>{o}</option>)}</select></Field>
      </div>
      <label className="cards-check"><input type="checkbox" checked={f.reschedule} onChange={(e) => setF({ ...f, reschedule: e.target.checked })} /> My answers change the next due dates</label>
      <ErrorLine text={task.error} />
      <div className="actions"><Button type="submit" disabled={task.busy}>{id ? "Rebuild" : "Create"}</Button></div>
    </form>
  );
}

