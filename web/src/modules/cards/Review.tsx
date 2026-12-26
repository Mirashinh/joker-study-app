import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../../core/api";
import { Button, Notice, Portrait, RansomTitle } from "../../ui";
import { CardFrame } from "./CardFrame";
import { bulk, FLAGS, go, leaf, plural, type ReviewState, to } from "./data";
import { type Key, reviewAction, type ReviewAction } from "./keys";
import { Confirm, Dialog, ErrorLine, Source } from "./parts";

const RATINGS = ["Again", "Hard", "Good", "Easy"];
const SHORTCUTS = [["Space", "Answer, then Good"], ["1 2 3 4", "Again, Hard, Good, Easy"], ["Z", "Undo"], ["E", "Edit"],
  ["-", "Bury card"], ["=", "Bury note"], ["@", "Suspend card"], ["!", "Suspend note"], ["*", "Mark"], ["Ctrl + 1 to 7", "Flag"]];

export function Review({ deckId }: { deckId: number }) {
  const [state, setState] = useState<ReviewState | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);  // answer compared with what was typed
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [menu, setMenu] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [turn, setTurn] = useState(0);
  const busy = useRef(false);
  const shownAt = useRef(0);
  const typed = useRef("");

  const show = useCallback((s: ReviewState) => {
    setState(s);
    setRevealed(false);
    setAnswer(null);
    setTurn((t) => t + 1);
    typed.current = "";
    shownAt.current = Date.now();
  }, []);

  const attempt = useCallback(async (fn: () => Promise<ReviewState>, said?: string) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const s = await fn();
      show(s);
      setMessage(s.leech ? { text: "You often miss this card (“leech” tag). Rephrase it, or split it in two." }
        : said ? { text: said } : null);
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
      if (e instanceof ApiError && e.status === 409) await api.get<ReviewState>(`/cards/review/${deckId}`).then(show, () => {});
    } finally {
      busy.current = false;
    }
  }, [deckId, show]);
  const load = useCallback(() => api.get<ReviewState>(`/cards/review/${deckId}`), [deckId]);
  useEffect(() => { void attempt(load); }, [attempt, load]);

  // a learning card comes back by itself
  const wait = state?.done?.next_learn_secs;
  useEffect(() => {
    if (wait == null) return;
    const timer = setTimeout(() => void attempt(load), Math.min(Math.max(wait, 5) + 1, 3600) * 1000);
    return () => clearTimeout(timer);
  }, [wait, turn, attempt, load]);

  useEffect(() => {
    if (!message || message.bad || message.text.length > 60) return; // an error or a tip stays until closed
    const timer = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(timer);
  }, [message]);

  const card = state?.card;
  const act = useCallback((a: ReviewAction) => {
    if (a.do === "undo") return void attempt(async () => {
      const { undone } = await api.post<{ undone: string }>("/cards/undo");
      const s = await load();
      setTimeout(() => setMessage({ text: `Undone: ${undone}` }));
      return s;
    });
    if (!card || busy.current) return;
    const change = (action: string, value: number | string | undefined, said: string) =>
      void attempt(async () => { await bulk([card.id], action, value); return load(); }, said);
    if (a.do === "reveal") {
      setRevealed(true);
      if (card.typed) void api.post<{ answer: string }>(`/cards/cards/${card.id}/compare`, { typed: typed.current })
        .then((r) => setAnswer(r.answer), () => setAnswer(card.answer));
    } else if (a.do === "rate") void attempt(() => api.post<ReviewState>(`/cards/review/${deckId}/answer`,
      { card_id: card.id, rating: a.rating, taken_ms: Date.now() - shownAt.current }));
    else if (a.do === "edit") go("note", card.note_id);
    else if (a.do === "mark") change(card.marked ? "remove_tags" : "add_tags", "marked", card.marked ? "Mark removed" : "Note marked");
    else if (a.do === "flag") change("flag", card.flag === a.flag ? 0 : a.flag, card.flag === a.flag ? "Flag removed" : `Flag ${FLAGS[a.flag]!.toLowerCase()}`);
    else change(a.action, undefined, { bury: "Card buried until tomorrow", bury_note: "Note buried until tomorrow",
      suspend: "Card suspended", suspend_note: "Note suspended" }[a.action]);
  }, [attempt, load, card, deckId]);

  const press = useCallback((e: Key) => {
    const a = reviewAction(e, revealed);
    if (a) act(a);
    return !!a;
  }, [act, revealed]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as Element;
      if (e.defaultPrevented || e.repeat || document.querySelector("dialog[open]") || el.closest("input, textarea, select, [contenteditable]")) return;
      if ((e.key === " " || e.key === "Enter") && el.closest("a, button:not(.cards-main)")) return; // a button chosen by keyboard keeps its role
      if (press(e)) e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [press]);

  if (!state) return message ? <div className="cards-page"><ErrorLine text={message.text} /><p><a href={to()}>Back to decks</a></p></div> : null;
  const { counts, done } = state;
  const pick = (a: ReviewAction) => { setMenu(false); act(a); };
  return (
    // after a click, the keyboard goes back to reviewing
    <div className="cards-review" onClick={(e) => e.detail > 0 && (document.activeElement as HTMLElement | null)?.blur()}>
      <header>
        <a href={to()} aria-label="Back to decks" className="cards-back">◂</a>
        <h1>{leaf(state.deck.name)}</h1>
        <span className="cards-counts" aria-label="Cards left">
          {([["new", "New"], ["learn", "Learning"], ["review", "Due"]] as const).map(([k, label]) => (
            <b key={k} className={`${k} ${card?.queue === k ? "now" : ""} ${counts[k] ? "" : "zero"}`} title={label}><span className="sr">{label}: </span>{counts[k]}</b>
          ))}
        </span>
        <span className="cards-tools">
          <button className="link" disabled={!state.undo} title={state.undo ? `Undo: ${state.undo} (Z)` : "Nothing to undo"} onClick={() => act({ do: "undo" })}>Undo</button>
          {card && <button className="link" title="Edit note (E)" onClick={() => act({ do: "edit" })}>Edit</button>}
          {card && <button className="link" onClick={() => setMenu(true)}>More</button>}
        </span>
      </header>
      {message && <div className="cards-message"><Notice kind={message.bad ? "error" : "info"} action={<button className="link" onClick={() => setMessage(null)}>Close</button>}>{message.text}</Notice></div>}
      {card && <>
        <div className={`cards-card flag${card.flag}`} key={turn}>
          <CardFrame html={revealed ? answer ?? card.answer : card.question} css={card.css} ord={card.ord} answer={revealed}
            onKey={(key, code) => press({ key, code, ctrlKey: false, metaKey: false, altKey: false })} onTyped={(t) => (typed.current = t)} />
        </div>
        {(card.source || card.marked || card.flag > 0) && (
          <div className="cards-foot">
            {card.flag > 0 && <span className={`cards-flag flag${card.flag}`}>Flag {FLAGS[card.flag]!.toLowerCase()}</span>}
            {card.marked && <span>★ Marked</span>}
            <Source source={card.source} />
          </div>
        )}
        <div className="cards-bar">
          {revealed ? RATINGS.map((label, i) => (
            <button key={label} className={`cards-main cards-rate r${i + 1}`} onClick={() => act({ do: "rate", rating: i + 1 })}>
              <small>{card.intervals[i]}</small><strong>{label}</strong><kbd aria-hidden>{i + 1}</kbd>
            </button>
          )) : <button className="cards-main cards-rate reveal" onClick={() => act({ do: "reveal" })}><strong>Show answer</strong><kbd aria-hidden>Space</kbd></button>}
        </div>
      </>}
      {done && (
        <div className="cards-done">
          <div className="cards-burst" aria-hidden />
          <Portrait image="overtime" alt="Pip" size={170} />
          <RansomTitle text="Deck done" as="h2" size="clamp(2.6rem, 8vw, 5rem)" />
          <p role="status">You have finished this deck for today.{done.next_learn_secs != null && ` A card comes back in ${plural(Math.max(1, Math.ceil(done.next_learn_secs / 60)), "minute")}.`}</p>
          <div className="actions">
            <Button onClick={() => go()}>Decks</Button>
            {done.buried && <Button look="quiet" onClick={() => attempt(async () => { await api.post(`/cards/decks/${deckId}/unbury`); return load(); })}>Unbury cards</Button>}
            {done.more_new && <Button look="quiet" onClick={() => attempt(async () => { await api.post(`/cards/decks/${deckId}/extend`, { new: 10 }); return load(); })}>10 more new cards</Button>}
            {done.more_review && <Button look="quiet" onClick={() => attempt(async () => { await api.post(`/cards/decks/${deckId}/extend`, { review: 50 }); return load(); })}>50 more reviews</Button>}
          </div>
        </div>
      )}
      <Dialog open={menu} title="Card" onClose={() => setMenu(false)}>
        {card && <>
          <div className="cards-flags" role="group" aria-label="Flag">
            {FLAGS.slice(1).map((f, i) => <button key={f} className={`flag${i + 1}`} aria-pressed={card.flag === i + 1} aria-label={`Flag ${f.toLowerCase()}`} title={f} onClick={() => pick({ do: "flag", flag: i + 1 })}>⚑</button>)}
          </div>
          <ul className="cards-links">
            <li><button onClick={() => pick({ do: "bulk", action: "bury" })}>Bury until tomorrow<kbd>-</kbd></button></li>
            <li><button onClick={() => pick({ do: "bulk", action: "suspend" })}>Suspend<kbd>@</kbd></button></li>
            <li><button onClick={() => pick({ do: "mark" })}>{card.marked ? "Remove mark" : "Mark note"}<kbd>*</kbd></button></li>
            <li><button className="danger" onClick={() => { setMenu(false); setDeleting(true); }}>Delete note</button></li>
          </ul>
        </>}
        <details className="cards-keys"><summary>Shortcuts</summary><dl>{SHORTCUTS.map(([k, what]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{what}</dd></div>)}</dl></details>
      </Dialog>
      <Confirm open={deleting} title="Delete note" yes="Delete" onClose={() => setDeleting(false)}
        onYes={async () => { await bulk([card!.id], "delete"); await attempt(load, "Note deleted"); }}>
        <p>The note and all its cards disappear. “Undo” brings them back as long as the app stays open.</p>
      </Confirm>
    </div>
  );
}
