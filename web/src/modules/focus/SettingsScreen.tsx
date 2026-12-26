import { type FormEvent, useState } from "react";
import { api } from "../../core/api";
import { useSubjects } from "../../core/subjects";
import { Button, Dialog, Field, Notice, Panel, RansomTitle } from "../../ui";
import { SCENE_SOURCES } from "../../ui/StudyScene";
import { Chip } from "./parts";
import { type Category, changed, saveSettings, type Settings, useFocus } from "./store";

const FIELDS = [
  ["focus_minutes", "Focus (min)", 1, 240], ["short_minutes", "Short break (min)", 1, 60],
  ["long_minutes", "Long break (min)", 1, 120], ["long_every", "Sessions before a long break", 2, 12],
] as const;
const COLORS = [
  ["#e60012", "Red"], ["#e8710a", "Orange"], ["#d9a400", "Yellow"], ["#0a7a3d", "Green"],
  ["#0097b2", "Cyan"], ["#2f5bea", "Blue"], ["#8a3ffc", "Purple"], ["#6f6f78", "Grey"],
] as const;

export function SettingsScreen() {
  const { state, error } = useFocus();
  const [editing, setEditing] = useState<Category | "new" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (!state) return error && <div className="page"><Notice kind="error">{error}</Notice></div>;
  const used = state.categories.filter((c) => !c.archived);
  const archived = state.categories.filter((c) => c.archived);
  const restore = async (c: Category) => {
    try {
      await api.patch(`/focus/categories/${c.id}`, { archived: false });
      setProblem(null);
      await changed();
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  return (
    <div className="page">
      <RansomTitle text="Settings" size="clamp(2.1rem, 6vw, 3rem)" />
      {(error ?? problem) && <Notice kind="error">{error ?? problem}</Notice>}
      <div className="cols">
        <Panel tag="Durations and scene"><Preferences initial={state.settings} /></Panel>
        <Panel flat tag="Categories">
          {!used.length && <p className="muted">No categories. They split your time in the statistics.</p>}
          <ul className="rows">
            {used.map((c) => (
              <li key={c.id}><div><Chip {...c} /></div>
                <Button small look="dark" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}>Edit</Button></li>
            ))}
          </ul>
          <div className="actions"><Button onClick={() => setEditing("new")}>Add</Button></div>
          {archived.length > 0 && (
            <details className="focus-archived">
              <summary>Archived ({archived.length})</summary>
              <ul className="rows">
                {archived.map((c) => (
                  <li key={c.id}><div><Chip {...c} /></div>
                    <Button small look="quiet" aria-label={`Restore ${c.name}`} onClick={() => restore(c)}>Restore</Button></li>
                ))}
              </ul>
            </details>
          )}
        </Panel>
      </div>
      <Dialog open={!!editing} title={editing === "new" ? "New category" : "Edit category"} onClose={() => setEditing(null)}>
        {editing && <CategoryForm category={editing === "new" ? null : editing} done={() => setEditing(null)} />}
      </Dialog>
    </div>
  );
}

function Preferences({ initial }: { initial: Settings }) {
  const { busy } = useFocus();
  const [numbers, setNumbers] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map(([k]) => [k, String(initial[k])])));
  const [scene, setScene] = useState(initial.scene);
  const [animation, setAnimation] = useState(initial.animation);
  const [saved, setSaved] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const durations = Object.fromEntries(FIELDS.map(([k]) => [k, Number(numbers[k])])) as Omit<Settings, "scene" | "animation">;
    setSaved(await saveSettings({ ...durations, scene, animation }));
  };
  return (
    <form className="focus-edit" onSubmit={submit} onChange={() => setSaved(false)}>
      <div className="focus-numbers">
        {FIELDS.map(([key, label, min, max]) => (
          <Field key={key} label={label}>
            <input className="input" type="number" inputMode="numeric" required min={min} max={max} value={numbers[key]}
              onChange={(e) => setNumbers({ ...numbers, [key]: e.target.value })} />
          </Field>
        ))}
      </div>
      <p className="muted">A new duration applies to the next session.</p>
      <fieldset className="focus-choices">
        <legend>Scene</legend>
        {SCENE_SOURCES.map(({ id, label, note }) => (
          <label key={id}><input type="radio" name="scene" checked={scene === id} onChange={() => setScene(id)} />
            <span>{label}<br /><span className="muted">{note}</span></span></label>
        ))}
      </fieldset>
      <div className="focus-choices">
        <label><input type="checkbox" checked={animation} onChange={(e) => setAnimation(e.target.checked)} /><span>Animated scene</span></label>
      </div>
      <div className="actions"><Button type="submit" disabled={busy}>Save</Button></div>
      {saved && <Notice kind="ok">Settings saved.</Notice>}
    </form>
  );
}

function CategoryForm({ category: c, done }: { category: Category | null; done: () => void }) {
  const subjects = useSubjects();
  const [name, setName] = useState(c?.name ?? "");
  const [color, setColor] = useState<string>(c?.color ?? COLORS[0][0]);
  const [subject, setSubject] = useState(c?.subject_id ?? null);
  const [error, setError] = useState<string | null>(null);
  const attempt = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await changed();
      done();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body = { name, color, subject_id: subject };
    void attempt(() => (c ? api.patch(`/focus/categories/${c.id}`, body) : api.post("/focus/categories", body)));
  };
  return (
    <form className="focus-edit" onSubmit={submit}>
      <Field label="Name"><input className="input" autoFocus required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <fieldset className="focus-colors">
        <legend>Colour</legend>
        {COLORS.map(([hex, label]) => (
          <label key={hex} title={label}><input type="radio" name="color" aria-label={label} checked={color === hex} onChange={() => setColor(hex)} /><i style={{ background: hex }} /></label>
        ))}
      </fieldset>
      <Field label="Subject (optional)">
        <select className="input" value={subject ?? ""} onChange={(e) => setSubject(Number(e.target.value) || null)}>
          <option value="">None</option>
          {subject !== null && !subjects.some((s) => s.id === subject) && <option value={subject}>Archived subject</option>}
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Field>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="actions">
        <Button type="submit">Save</Button>
        {c && <Button look="quiet" onClick={() => attempt(() => api.patch(`/focus/categories/${c.id}`, { archived: true }))}>Archive</Button>}
      </div>
    </form>
  );
}
