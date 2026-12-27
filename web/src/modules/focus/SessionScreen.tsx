import { type FormEvent, type SyntheticEvent, useEffect, useState } from "react";
import { Bubble, Button, Field, type Mood, Notice, Panel, Portrait, RansomTitle } from "../../ui";
import { StudyScene } from "../../ui/StudyScene";
import { Chip, MinutesField } from "./parts";
import { act, finish, type Rest, type Session, start, type State, useFocus } from "./store";
import { clock, duration, type Phase, phase, remaining } from "./time";

const WORK = { image: "focus", alt: "Portrait for focus time" };
const LOOKS: Record<Phase, { mood: Mood; tag: string; image: string; alt: string }> = {
  ready: { mood: "focus", tag: "Ready", ...WORK },
  focus: { mood: "focus", tag: "Focus", ...WORK },
  over: { mood: "over", tag: "Overtime", image: "overtime", alt: "Portrait for overtime" },
  review: { mood: "focus", tag: "End note", ...WORK },
  break: { mood: "pause", tag: "Break", image: "mascot", alt: "Pip" },
  "break-over": { mood: "over", tag: "Break over", image: "mascot", alt: "Pip" },
};

function line(p: Phase, s: Session, now: number): string {
  if (s.paused_since) return "Paused. Time is not counted.";
  const left = Math.ceil(remaining(s, now) / 60);
  if (p === "focus") return left > 1 ? `${left} minutes left. One thing at a time.` : "Last minute. Finish your sentence.";
  if (p === "over") return "Time's up. Finish whenever you like.";
  if (p === "break") return "Move a little, drink some water. I'm watching the clock.";
  return "The break is over. Shall we get back to it?";
}

export function SessionScreen() {
  const { state, error, now, muted } = useFocus();
  if (!state) return error && <div className="page"><Notice kind="error">{error}</Notice></div>;
  const s = state.session;
  const p = phase(s, now);
  const look = LOOKS[p];
  return (
    <StudyScene mood={look.mood} source={state.settings.scene} still={!state.settings.animation}
      className={`focus-scene ${s?.paused_since ? "focus-held" : ""}`}>
      <header className="focus-top">
        <div>
          <div className="tag">{s?.paused_since ? "Paused" : look.tag}</div>
          {s && p !== "review" && <Aim session={s} />}
        </div>
        {error && <Notice kind="error">{error}</Notice>}
        {!s && state.undo && <Undo key={state.undo.id} undo={state.undo} />}
        {(p === "focus" || p === "break") && muted && <Notice>Sound is off after a reload. Click the page to turn it back on.</Notice>}
      </header>
      {!s ? <Ready state={state} /> : p === "review" ? <Review key={s.id} state={state} session={s} /> : (
        <>
          <Clock text={clock(remaining(s, now))} />
          <div className="focus-low">
            <div className="focus-who">
              <Portrait image={look.image} alt={look.alt} size={130} /><Bubble>{line(p, s, now)}</Bubble>
            </div>
            <Controls session={s} dark={look.mood === "over"} />
          </div>
        </>
      )}
    </StudyScene>
  );
}

function Aim({ session: s }: { session: Session }) {
  if (s.kind === "break") return <p className="focus-aim">{s.rest === "long" ? "Long break" : "Short break"}</p>;
  return (
    <>
      {s.intention && <p className="focus-aim">{s.intention}</p>}
      {s.category && <Chip {...s.category} />}
    </>
  );
}

/** Fixed width per character: digits do not shift from one second to the next. */
const Clock = ({ text }: { text: string }) => (
  <div className={`focus-clock ${text.length > 6 ? "long" : text.length > 5 ? "signed" : ""}`} role="timer" aria-label={text}>
    {[...text].map((c, i) => <span key={i} aria-hidden className={/\d/.test(c) ? "" : "thin"}>{c}</span>)}
  </div>
);

function Controls({ session: s, dark }: { session: Session; dark: boolean }) {
  const { busy } = useFocus();
  const stop = (
    <Button look={dark ? "dark" : "main"} disabled={busy} onClick={() => act(s.id, "end")}>
      {s.kind === "break" ? "End break" : "Finish"}
    </Button>
  );
  if (s.kind === "break") return <div className="focus-buttons">{stop}</div>;
  return (
    <div className="focus-buttons">
      {stop}
      <Button look="quiet" disabled={busy} onClick={() => act(s.id, s.paused_since ? "resume" : "pause")}>
        {s.paused_since ? "Resume" : "Pause"}
      </Button>
      <button type="button" className="link" disabled={busy} onClick={() => act(s.id, "abandon")}>Drop</button>
    </div>
  );
}

function Undo({ undo }: { undo: NonNullable<State["undo"]> }) {
  const { busy } = useFocus();
  const [left, setLeft] = useState(() => Date.parse(undo.until) - Date.now());
  useEffect(() => {
    const timer = setInterval(() => setLeft(Date.parse(undo.until) - Date.now()), 250);
    return () => clearInterval(timer);
  }, [undo.until]);
  if (left <= 0) return null;
  return (
    <Notice action={<Button small look="dark" disabled={busy} onClick={() => act(undo.id, "undo")}>Undo ({Math.ceil(left / 1000)} s)</Button>}>
      Session dropped, not counted.
    </Notice>
  );
}

function Ready({ state }: { state: State }) {
  const { busy } = useFocus();
  const [intention, setIntention] = useState("");
  const [category, setCategory] = useState(state.last_category_id);
  const [minutes, setMinutes] = useState(String(state.settings.focus_minutes));
  const usable = state.categories.filter((c) => !c.archived);
  const { done, every, kind } = state.next_break;
  const before = every - done;
  const go = (e: FormEvent) => {
    e.preventDefault();
    void start({ intention, category_id: usable.some((c) => c.id === category) ? category : null, minutes: Number(minutes) });
  };
  return (
    <div className="focus-ready">
      <RansomTitle text="Time to work" size="clamp(1.6rem, 2.9vw, 2.6rem)" />
      <Panel className="focus-form">
        <form onSubmit={go}>
          <Field label="Goal (optional)">
            <input className="input" maxLength={200} value={intention} placeholder="What do you want to finish?" onChange={(e) => setIntention(e.target.value)} />
          </Field>
          <div className="focus-pair">
            <Field label="Category">
              <select className="input" value={category ?? ""} onChange={(e) => setCategory(Number(e.target.value) || null)}>
                <option value="">No category</option>
                {usable.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Minutes">
              <input className="input" type="number" inputMode="numeric" required min={1} max={240} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
            </Field>
          </div>
          {!usable.length && <p className="muted"><a href="#/focus/settings">Create a category</a> to see where your time goes.</p>}
          <div className="actions"><Button type="submit" disabled={busy}>Start</Button></div>
        </form>
      </Panel>
      <p className="focus-count">
        {kind === "long" || before === 1 ? "Long break after this session" : `Long break in ${before} sessions`}
      </p>
    </div>
  );
}

function Review({ state, session: s }: { state: State; session: Session }) {
  const { busy } = useFocus();
  const { settings, next_break: next } = state;
  const counted = String(Math.round(s.net_s / 60));
  // Draft kept: changing page or reloading does not lose the note.
  const draft = `joker-focus-note-${s.id}`;
  const [note, setNote] = useState(() => localStorage.getItem(draft) ?? "");
  const write = (text: string) => {
    setNote(text);
    localStorage.setItem(draft, text);
  };
  const [minutes, setMinutes] = useState(counted);
  const [rest, setRest] = useState<Rest>(next.kind);
  const rests: [Rest, string, number][] = [["short", "Short", settings.short_minutes], ["long", "Long", settings.long_minutes]];
  const save = (e: SyntheticEvent<HTMLElement>, take: boolean) => {
    e.preventDefault();
    if (e.currentTarget.closest("form")!.reportValidity())
      void finish(s.id, { note, corrected_minutes: minutes === counted ? null : Number(minutes), rest: take ? rest : null })
        .then((saved) => saved && localStorage.removeItem(draft));
  };
  return (
    <div className="focus-ready">
      <RansomTitle text={s.early ? "Done" : "Well done"} size="clamp(2rem, 4vw, 3.4rem)" />
      <Panel flat className="focus-form">
        <form onSubmit={(e) => save(e, true)}>
          <p><strong>{s.intention || "Focus session"}</strong><br />
            <span className="muted">{duration(s.net_s)} of focus{s.early && ", stopped before the planned end"}</span></p>
          <Field label="Note"><textarea className="input" autoFocus maxLength={20000} value={note} placeholder="What you did, what is left." onChange={(e) => write(e.target.value)} /></Field>
          <MinutesField value={minutes} max={s.max_minutes} onChange={setMinutes} />
          <fieldset className="focus-rest">
            <legend>Break</legend>
            {rests.map(([id, label, m]) => (
              <label key={id}><input type="radio" name="rest" checked={rest === id} onChange={() => setRest(id)} />{label}, {m} min</label>
            ))}
          </fieldset>
          <div className="actions">
            <Button type="submit" disabled={busy}>Take the break</Button>
            <Button look="quiet" disabled={busy} onClick={(e) => save(e, false)}>Skip the break</Button>
          </div>
        </form>
      </Panel>
    </div>
  );
}
