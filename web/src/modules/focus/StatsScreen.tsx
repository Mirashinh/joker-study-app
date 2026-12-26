import { type FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "../../core/api";
import { navigate } from "../../core/router";
import { useData } from "../../core/useData";
import { Button, Dialog, Field, Notice, Panel, RansomTitle } from "../../ui";
import { Chip, MinutesField } from "./parts";
import { changed, type Session } from "./store";
import { duration } from "./time";

interface Total { seconds: number; sessions: number }
interface Stats {
  today: Total;
  week: (Total & { day: string })[];
  categories: (Total & { id: number | null; name: string | null; color: string | null })[];
}
interface Page { sessions: Session[]; more: boolean }

const count = (n: number) => `${n} session${n === 1 ? "" : "s"}`;
/** The day comes from the server as YYYY-MM-DD: noon avoids any time zone shift. */
const day = (iso: string, options: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00`).toLocaleDateString("en-GB", options);
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export function StatsScreen({ open }: { open: number | null }) {
  const stats = useData<Stats>("/focus/stats");
  const history = useHistory();
  const opened = useData<Session>(open ? `/focus/sessions/${open}` : null);
  const close = () => navigate("/focus/stats");
  const done = async () => {
    close();
    await Promise.all([stats.reload(), history.reload(), changed()]);
  };
  const error = stats.error ?? history.error ?? (open ? opened.error : null);
  const s = stats.data;
  const total = s?.week.reduce((n, d) => n + d.seconds, 0) ?? 0;
  return (
    <div className="page">
      <RansomTitle text="Statistics" size="clamp(2.1rem, 6vw, 3rem)" />
      {error && <Notice kind="error">{error}</Notice>}
      {s && (
        <div className="cols">
          <div className="focus-stack">
            <Panel tone="red" tag="Today">
              <p className="focus-big">{duration(s.today.seconds)}</p><p>{count(s.today.sessions)}</p>
            </Panel>
            <Panel tag="By category, 7 days">
              {s.categories.length ? <Bars rows={s.categories.map((c) => ({ key: String(c.id), label: c.name ?? "No category", ...c }))} />
                : <p className="muted">Nothing yet. Finish a session to see the split.</p>}
            </Panel>
          </div>
          <Panel tag="Last 7 days">
            <Bars rows={s.week.map((d) => ({ key: d.day, label: day(d.day, { weekday: "short", day: "numeric" }), ...d }))} />
            <p className="muted">Total: {duration(total)}</p>
          </Panel>
        </div>
      )}
      <p className="muted">A session counts for the day it started, even if it ends after midnight. Dropped sessions do not count.</p>
      <Panel flat tag="History">
        {history.sessions.length ? <History sessions={history.sessions} /> : <p className="muted">No finished session.</p>}
        {history.more && <div className="actions"><Button look="quiet" onClick={history.next}>Show more</Button></div>}
      </Panel>
      <Dialog open={!!opened.data} title="Session" onClose={close}>
        {opened.data && <Edit key={opened.data.id} session={opened.data} done={done} />}
      </Dialog>
    </div>
  );
}

function useHistory() {
  const [page, setPage] = useState<Page & { error: string | null }>({ sessions: [], more: false, error: null });
  const load = useCallback(async (before?: number) => {
    try {
      const next = await api.get<Page>(`/focus/sessions${before ? `?before=${before}` : ""}`);
      setPage((p) => ({ sessions: before ? [...p.sessions, ...next.sessions] : next.sessions, more: next.more, error: null }));
    } catch (e) {
      setPage((p) => ({ ...p, error: (e as Error).message }));
    }
  }, []);
  useEffect(() => void load(), [load]);
  return { ...page, reload: () => load(), next: () => load(page.sessions.at(-1)?.id) };
}

function Bars({ rows }: { rows: (Total & { key: string; label: string; color?: string | null })[] }) {
  const top = Math.max(...rows.map((r) => r.seconds), 1);
  return (
    <ul className="focus-bars">
      {rows.map((r) => (
        <li key={r.key} title={`${r.label}: ${duration(r.seconds)}, ${count(r.sessions)}`}>
          <span>{r.color && <i style={{ background: r.color }} />}{r.label}</span>
          <div aria-hidden><b style={{ width: `${(r.seconds / top) * 100}%` }} /></div>
          <span>{duration(r.seconds)}<span className="sr">, {count(r.sessions)}</span></span>
        </li>
      ))}
    </ul>
  );
}

const History = ({ sessions }: { sessions: Session[] }) => (
  <ul className="rows focus-history">
    {sessions.map((s, i) => (
      <li key={s.id}>
        <div>
          {s.day !== sessions[i - 1]?.day && <h3>{day(s.day, { weekday: "long", day: "numeric", month: "long" })}</h3>}
          <strong>{s.intention || "Focus session"}</strong>
          {s.category && <> <Chip {...s.category} /></>}<br />
          <span className="muted">
            {time(s.started_at)} à {time(s.ended_at!)}, {duration(s.counted_s)}
            {s.corrected_minutes !== null && " (corrected)"}{s.early && ", stopped early"}
          </span>
          {s.note && <p className="focus-note">{s.note}</p>}
        </div>
        <Button small look="dark" aria-label={`Edit the session of ${time(s.started_at)}`} onClick={() => navigate(`/focus/stats/${s.id}`)}>Edit</Button>
      </li>
    ))}
  </ul>
);

function Edit({ session: s, done }: { session: Session; done: () => Promise<void> }) {
  const shown = String(Math.round(s.counted_s / 60));
  const [note, setNote] = useState(s.note);
  const [minutes, setMinutes] = useState(shown);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await done();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    void attempt(() => api.patch(`/focus/sessions/${s.id}`, { note, ...(minutes !== shown && { corrected_minutes: Number(minutes) }) }));
  };
  if (sure) return (
    <>
      <p>Delete this session of {duration(s.counted_s)} and its note? It leaves the statistics for good.</p>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="actions">
        <Button onClick={() => attempt(() => api.delete(`/focus/sessions/${s.id}`))}>Delete</Button>
        <Button look="dark" autoFocus onClick={() => setSure(false)}>Keep</Button>
      </div>
    </>
  );
  return (
    <form className="focus-edit" onSubmit={save}>
      <p><strong>{s.intention || "Focus session"}</strong><br />
        <span className="muted">{day(s.day, { dateStyle: "full" })}, {time(s.started_at)}. Measured: {duration(s.net_s)}.</span></p>
      <Field label="Note"><textarea className="input" autoFocus maxLength={20000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <MinutesField value={minutes} max={s.max_minutes} onChange={setMinutes} />
      {error && <Notice kind="error">{error}</Notice>}
      <div className="actions">
        <Button type="submit">Save</Button>
        <Button look="quiet" onClick={() => setSure(true)}>Delete</Button>
      </div>
    </form>
  );
}
