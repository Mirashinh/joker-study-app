import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../core/api";
import { Button, Field, Notice } from "../../ui";
import { bulk, FLAGS, go, leaf, plural, type Row, to } from "./data";
import { Confirm, DeckPicker, Dialog, ErrorLine, Page, useTask } from "./parts";

const PAGE = 100;
const QUICK = [["Due", "is:due"], ["New", "is:new"], ["Leeches", "prop:lapses>=3"], ["Suspended", "is:suspended"], ["Buried", "is:buried"], ["Flag", "-flag:0"], ["Added this week", "added:7"]] as const;
const COLUMNS = [["noteFld", "Text"], ["deck", "Deck"], ["cardDue", "Due date"], ["cardIvl", "Interval"]] as const;

export function Browse({ query }: { query: string }) {
  const [text, setText] = useState(query);
  const [sort, setSort] = useState<{ key: string; reverse: boolean }>({ key: "noteFld", reverse: false });
  const [ids, setIds] = useState<number[] | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [undo, setUndo] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [ask, setAsk] = useState<"move" | "tags" | "flag" | "delete" | null>(null);
  const turn = useRef(0);
  const task = useTask();

  const search = useCallback(async (seen = PAGE) => {
    const mine = ++turn.current;
    try {
      const found = (await api.post<{ ids: number[] }>("/cards/search", { query, sort: sort.key, reverse: sort.reverse })).ids;
      const shown: Row[] = [];
      for (let i = 0; i < Math.min(seen, found.length); i += 500) shown.push(...await api.post<Row[]>("/cards/rows", { ids: found.slice(i, Math.min(seen, i + 500)) }));
      const status = await api.get<{ undo: string | null }>("/cards/undo");
      if (mine !== turn.current) return;
      setIds(found);
      setRows(shown);
      setUndo(status.undo);
      const alive = new Set(found);
      setPicked((p) => new Set([...p].filter((id) => alive.has(id))));
    } catch (e) {
      if (mine === turn.current) { setIds(null); setRows([]); throw e; }
    }
  }, [query, sort]);
  const { run } = task;
  const runRef = useRef(run);
  useEffect(() => { runRef.current = run; });
  useEffect(() => { setText(query); void runRef.current(search); }, [search, query]);

  const submit = (e: FormEvent) => { e.preventDefault(); setSaid(null); if (text === query) void run(search); else go("browse", text); };
  const change = async (action: string, value: string | number | undefined, what: string) => {
    const r = await bulk([...picked], action, value);
    setSaid(`${what}: ${plural(r.changed, "item")}.`);
    setAsk(null);
    await search(Math.max(PAGE, rows.length));
  };
  const now = (action: string, what: string) => void run(() => change(action, undefined, what));
  const toggle = (id: number) => setPicked((p) => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n; });
  const all = !!ids?.length && picked.size === ids.length;

  return (
    <Page title="Browse" wide>
      <form className="cards-search on-ink" onSubmit={submit} role="search">
        <input className="input" type="search" aria-label="Anki search" value={text} onChange={(e) => setText(e.target.value)} placeholder="A word, deck:Biology, tag:chapter1, is:due…" />
        <Button type="submit">Search</Button>
      </form>
      <div className="cards-quick">
        {QUICK.map(([label, q]) => <a key={q} href={to("browse", q)} aria-current={query === q ? "true" : undefined}>{label}</a>)}
        {query && <a href={to("browse")}>All</a>}
      </div>
      <ErrorLine text={task.error} />
      {(said || undo) && <p className="cards-said" role="status">{said} {undo && <button className="link" onClick={() => run(async () => { const r = await api.post<{ undone: string }>("/cards/undo"); setSaid(`Undone: ${r.undone}.`); await search(Math.max(PAGE, rows.length)); })}>Undo “{undo}”</button>}</p>}
      {ids && (ids.length === 0 ? <Notice>No matching card.</Notice> : (
        <div className="cards-table">
          <table>
            <thead><tr>
              <th><input type="checkbox" aria-label={`Select all: ${plural(ids.length, "card")}`} checked={all} ref={(el) => { if (el) el.indeterminate = picked.size > 0 && !all; }} onChange={() => setPicked(all ? new Set() : new Set(ids))} /></th>
              {COLUMNS.map(([key, label]) => (
                <th key={key} className={key} aria-sort={sort.key === key ? (sort.reverse ? "descending" : "ascending") : undefined}>
                  <button onClick={() => setSort({ key, reverse: sort.key === key && !sort.reverse })}>{label}{sort.key === key && (sort.reverse ? " ▾" : " ▴")}</button>
                </th>
              ))}
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={`${picked.has(r.id) ? "picked" : ""} ${r.suspended ? "suspended" : ""}`}>
                  <td><input type="checkbox" aria-label={`Select: ${r.text}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} /></td>
                  <td className="noteFld">
                    <a href={to("note", r.note_id)}>{r.flag > 0 && <span className={`cards-flag flag${r.flag}`} title={`Flag ${FLAGS[r.flag]!.toLowerCase()}`}>⚑</span>}{r.text || "(vide)"}</a>
                    <small>{r.template}{r.suspended && " · suspended"}{r.buried && " · buried"}{r.tags.map((t) => <i key={t}>{t}</i>)}</small>
                  </td>
                  <td className="deck" title={r.deck}>{leaf(r.deck)}</td><td className="cardDue">{r.due}</td><td className="cardIvl">{r.interval}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="cards-total">{plural(ids.length, "card")}{rows.length < ids.length && <> <Button small look="dark" onClick={() => run(() => search(rows.length + PAGE))}>Show more</Button></>}</p>
        </div>
      ))}
      {picked.size > 0 && (
        <div className="cards-bulk" role="toolbar" aria-label="Actions on the selection">
          <strong>{plural(picked.size, "choisie")}</strong>
          <button onClick={() => setAsk("move")}>Move</button>
          <button onClick={() => setAsk("tags")}>Tags</button>
          <button onClick={() => setAsk("flag")}>Flag</button>
          <button onClick={() => now("suspend", "Suspended")}>Suspend</button>
          <button onClick={() => now("bury", "Buried")}>Bury</button>
          <button onClick={() => now("restore", "Restored")}>Restore</button>
          <button onClick={() => setAsk("delete")}>Delete</button>
          <button onClick={() => setPicked(new Set())} aria-label="Clear selection">✕</button>
        </div>
      )}
      <Dialog open={ask === "move"} title="Move" onClose={() => setAsk(null)}>{ask === "move" && <Move count={picked.size} run={(id) => change("move", id, "Moved")} />}</Dialog>
      <Dialog open={ask === "tags"} title="Tags" onClose={() => setAsk(null)}>{ask === "tags" && <Tags run={(add, tags) => change(add ? "add_tags" : "remove_tags", tags, add ? "Tags added" : "Tags removed")} />}</Dialog>
      <Dialog open={ask === "flag"} title="Flag" onClose={() => setAsk(null)}>
        <div className="cards-flags">{FLAGS.map((f, i) => <button key={f} className={`flag${i}`} aria-label={f} title={f} onClick={() => run(() => change("flag", i, `Flag ${f.toLowerCase()}`))}>{i ? "⚑" : "✕"}</button>)}</div>
      </Dialog>
      <Confirm open={ask === "delete"} title="Delete" yes="Delete" onClose={() => setAsk(null)} onYes={() => change("delete", undefined, "Notes deleted")}>
        <p>The notes of <b>{plural(picked.size, "card")}</b> will be deleted, with all their cards.</p>
      </Confirm>
    </Page>
  );
}

function Move({ count, run }: { count: number; run: (deck: number) => Promise<void> }) {
  const [deck, setDeck] = useState<number | null>(null);
  const task = useTask();
  return (
    <div className="cards-form">
      <DeckPicker value={deck} onChange={setDeck} label="To" />
      <ErrorLine text={task.error} />
      <div className="actions"><Button disabled={!deck || task.busy} onClick={() => task.run(() => run(deck!))}>Move {plural(count, "card")}</Button></div>
    </div>
  );
}

function Tags({ run }: { run: (add: boolean, tags: string) => Promise<void> }) {
  const [tags, setTags] = useState("");
  const task = useTask();
  return (
    <form className="cards-form" onSubmit={(e) => { e.preventDefault(); void task.run(() => run(true, tags)); }}>
      <Field label="Tags, separated by spaces"><input className="input" autoFocus required value={tags} onChange={(e) => setTags(e.target.value)} /></Field>
      <ErrorLine text={task.error} />
      <div className="actions"><Button type="submit" disabled={task.busy}>Add</Button><Button look="quiet" disabled={task.busy || !tags.trim()} onClick={() => task.run(() => run(false, tags))}>Remove</Button></div>
    </form>
  );
}
