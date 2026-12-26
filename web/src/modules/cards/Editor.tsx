import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../core/api";
import type { CardSource } from "../../core/cards";
import { useData } from "../../core/useData";
import { Button, Field, Notice, Panel } from "../../ui";
import { CardFrame } from "./CardFrame";
import { bulk, go, type Kind, type NoteType, plural, remember, type Rendered, to, typeLabel } from "./data";
import { FieldEditor, type FieldValue } from "./FieldEditor";
import { parse, serialize } from "./occlusion";
import { OcclusionEditor } from "./OcclusionEditor";
import { Confirm, DeckPicker, ErrorLine, Page, Source, useTask } from "./parts";

interface Note {
  id: number; notetype_id: number; kind: Kind; tags: string[]; fields: (FieldValue & { name: string })[];
  deck_id: number; cards: { id: number; ord: number; deck: string }[]; source: CardSource | null;
}
const ORDER: Kind[] = ["basic", "reversed", "cloze", "occlusion"];
const blank = (n: number): FieldValue[] => Array.from({ length: n }, () => ({ html: "", rich: "" }));
const splitTags = (text: string) => text.split(/\s+/).filter(Boolean);

export function NewNote({ deckId }: { deckId: number | null }) {
  const { data, error } = useData<NoteType[]>("/cards/notetypes");
  return <Page title="New card">{data ? <Form types={data} deckId={deckId} /> : <ErrorLine text={error} />}</Page>;
}

export function EditNote({ id }: { id: number }) {
  const types = useData<NoteType[]>("/cards/notetypes");
  const note = useData<Note>(`/cards/notes/${id}`);
  return (
    <Page title="Edit">
      {types.data && note.data ? <Form key={id} types={types.data} note={note.data} deckId={note.data.deck_id} reload={note.reload} /> : <ErrorLine text={note.error ?? types.error} />}
    </Page>
  );
}

function Form({ types, note, deckId, reload }: { types: NoteType[]; note?: Note; deckId: number | null; reload?: () => Promise<void> }) {
  const sorted = useMemo(() => {
    const rank = (t: NoteType) => (ORDER.indexOf(t.kind) + 1 || 99);
    return [...types].sort((a, b) => rank(a) - rank(b));
  }, [types]);
  const [typeId, setTypeId] = useState(() => {
    const last = Number(remember.get("type"));
    return note?.notetype_id ?? (sorted.some((t) => t.id === last) ? last : sorted[0]!.id);
  });
  const type = types.find((t) => t.id === typeId)!;
  const [deck, setDeck] = useState<number | null>(deckId ?? (Number(remember.get("deck")) || null));
  const [fields, setFields] = useState<FieldValue[]>(() => note?.fields ?? blank(type.fields.length));
  const [version, setVersion] = useState(0);
  const [tags, setTags] = useState(note?.tags.join(" ") ?? "");
  const [masks, setMasks] = useState(() => parse(note?.kind === "occlusion" ? note.fields[0]!.html : ""));
  const hideAll = useRef(true);
  const stash = useRef<FieldValue[]>([]);
  const [check, setCheck] = useState<{ problem: string | null; query: string | null } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [empties, setEmpties] = useState<number[]>([]);
  const [deleting, setDeleting] = useState(false);
  const allTags = useData<string[]>("/cards/tags").data ?? [];
  const task = useTask();
  const occlusion = type.kind === "occlusion";
  const mode = masks.masks.length || note ? masks.hideAll : hideAll.current;
  const image = occlusion ? new DOMParser().parseFromString(fields[1]?.html ?? "", "text/html").querySelector("img")?.getAttribute("src") ?? null : null;

  const first = fields[0]?.html ?? "";
  useEffect(() => {
    if (occlusion || !first.trim()) return setCheck(null);
    let live = true;
    const timer = setTimeout(() => {
      api.post<{ problem: string | null; query: string | null }>("/cards/notes/check", { notetype_id: typeId, fields: fields.map((f) => f.html), note_id: note?.id })
        .then((r) => live && setCheck(r), () => {});
    }, 400);
    return () => { live = false; clearTimeout(timer); };
    // only the first field counts for a duplicate
  }, [first, typeId, occlusion]);

  const pickType = (id: number) => {
    const t = types.find((x) => x.id === id)!;
    // keep what is already written; cloze text and occlusion have different fields, each finds its own
    const same = occlusion === (t.kind === "occlusion");
    const keep = same ? fields : stash.current;
    if (!same) stash.current = fields;
    setFields(blank(t.fields.length).map((f, i) => keep[i] ?? f));
    setTypeId(id);
    setVersion((v) => v + 1);
    setDone(null);
    task.clear();
    remember.set("type", id);
  };
  const change = (i: number, v: FieldValue) => { setFields((all) => all.map((f, j) => (j === i ? v : f))); setDone(null); };
  const save = (e?: FormEvent) => {
    e?.preventDefault();
    if (task.busy) return;
    void task.run(async () => {
      if (occlusion && !image) throw new Error("Add an image first.");
      if (occlusion && !masks.masks.length) throw new Error("Draw at least one mask on the image.");
      const values = fields.map((f, i) => (occlusion && i === 0 ? serialize(masks.masks, mode) : f.html));
      if (note) {
        const r = await api.put<{ empty_cards: number[] }>(`/cards/notes/${note.id}`, { fields: values, tags: splitTags(tags) });
        setEmpties(r.empty_cards);
        setDone("Note saved.");
        await reload?.();
      } else {
        if (!deck) throw new Error("Choose a deck, or create one.");
        const r = await api.post<{ cards: number }>("/cards/notes", { notetype_id: typeId, deck_id: deck, fields: values, tags: splitTags(tags) });
        remember.set("deck", deck);
        setFields(blank(type.fields.length));
        stash.current = [];
        setMasks({ masks: [], hideAll: mode });
        setVersion((v) => v + 1);
        setDone(`${plural(r.cards, "card added", "cards added")}.`);
      }
    });
  };

  return (
    <div className="cards-edit">
      <Panel flat className="cards-sheet">
        <form className="cards-form" onSubmit={save} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } }}>
          {!note && (
            <div className="cards-types" role="group" aria-label="Card type">
              {sorted.filter((t) => ORDER.includes(t.kind)).map((t) => <button type="button" key={t.id} aria-pressed={t.id === typeId} onClick={() => pickType(t.id)}>{typeLabel(t)}</button>)}
              {sorted.some((t) => !ORDER.includes(t.kind)) && (
                <select aria-label="Other type" value={ORDER.includes(type.kind) ? "" : typeId} onChange={(e) => pickType(Number(e.target.value))}>
                  <option value="" disabled>Other type</option>
                  {sorted.filter((t) => !ORDER.includes(t.kind)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              )}
            </div>
          )}
          {!note && <DeckPicker auto value={deck} onChange={setDeck} />}
          {occlusion && <OcclusionEditor image={image} masks={masks.masks} hideAll={mode}
            onImage={(name) => change(1, { html: `<img src="${name.replaceAll('"', "&quot;")}">`, rich: null })}
            onChange={(m, all) => { hideAll.current = all; setMasks({ masks: m, hideAll: all }); setDone(null); }} />}
          {type.fields.map((name, i) => (!occlusion || i > 1) && (
            <FieldEditor key={`${typeId}-${i}`} label={name} value={fields[i]!} version={version} cloze={type.cloze && !occlusion} autoFocus={i === 0} onChange={(v) => change(i, v)} />
          ))}
          <Field label="Tags">
            <input className="input" list="cards-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="chapter1 definition" />
          </Field>
          <datalist id="cards-tags">{allTags.map((t) => <option key={t} value={t} />)}</datalist>
          {check?.problem === "duplicate" && <Notice action={<a href={to("browse", check.query ?? "")}>View</a>}>A note already starts with this text.</Notice>}
          {check?.problem === "not_cloze" && <Notice>Clozes only work in the “Cloze” type.</Notice>}
          <ErrorLine text={task.error} />
          {done && <Notice kind="ok">{done}</Notice>}
          {empties.length > 0 && (
            <Notice action={<Button small look="dark" onClick={() => void task.run(async () => { await bulk(empties, "delete_cards"); setEmpties([]); await reload?.(); })}>Delete</Button>}>
              {plural(empties.length, "card has", "cards have")} no content left after this change.
            </Notice>
          )}
          <div className="actions">
            <Button type="submit" disabled={task.busy} title="Ctrl or ⌘ + Enter">{note ? "Save" : "Add"}</Button>
            {note && <Button look="quiet" onClick={() => history.back()}>Back</Button>}
            {note && <Button look="dark" onClick={() => setDeleting(true)}>Delete</Button>}
          </div>
        </form>
      </Panel>
      {note && <Preview note={note} type={type} />}
      {note && <Confirm open={deleting} title="Delete note" yes="Delete" onClose={() => setDeleting(false)}
        onYes={async () => { await bulk([note.cards[0]!.id], "delete"); go("browse"); }}>
        <p>{plural(note.cards.length, "card disappears", "cards disappear")} with this note.</p>
      </Confirm>}
    </div>
  );
}

function Preview({ note, type }: { note: Note; type: NoteType }) {
  const [pick, setPick] = useState(0);
  const [back, setBack] = useState(false);
  const card = note.cards[pick] ?? note.cards[0];
  const { data, error, reload } = useData<Rendered>(card ? `/cards/cards/${card.id}` : null);
  useEffect(() => { void reload(); }, [note, reload]);
  const template = type.templates[type.cloze ? 0 : card?.ord ?? 0];
  return (
    <aside className="cards-preview" aria-label="Preview">
      <div className="cards-tools">
        <div role="group" aria-label="Side">
          <button aria-pressed={!back} onClick={() => setBack(false)}>Question</button>
          <button aria-pressed={back} onClick={() => setBack(true)}>Answer</button>
        </div>
        {note.cards.length > 1 && (
          <select aria-label="Card" value={pick} onChange={(e) => setPick(Number(e.target.value))}>
            {note.cards.map((c, i) => <option key={c.id} value={i}>Card {i + 1}</option>)}
          </select>
        )}
      </div>
      <ErrorLine text={error} />
      <div className="cards-card">{data && <CardFrame html={back ? data.answer : data.question} css={data.css} ord={data.ord} answer={back} />}</div>
      <Source source={note.source} />
      {template && <details><summary>Template “{type.name}”</summary><pre>{template.front}</pre><pre>{template.back}</pre><pre>{type.css}</pre></details>}
    </aside>
  );
}
