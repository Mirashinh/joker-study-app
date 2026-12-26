import { type FormEvent, useEffect, useState } from "react";
import type { Recent, StudyModule } from "../core/module";
import { addSubject, editSubject, type Subject, useSubjects } from "../core/subjects";
import { Button, Dialog, Field, Notice, RansomTitle } from "../ui";

export function Sidebar({ modules, path, open }: { modules: StudyModule[]; path: string[]; open: boolean }) {
  return (
    <nav className={`side ${open ? "open" : ""}`} aria-label="Navigation">
      <a className="logo" href="#/" aria-label="Joker Study app, home">
        <RansomTitle text="Joker" size="2.5rem" as="div" />
        <b aria-hidden>STUDY APP</b>
      </a>
      <NewMenu modules={modules} />
      {modules.length > 0 && (
        <ul className="menu">
          {modules.map((m) => {
            const active = path[0] === m.id;
            return (
              <li key={m.id}>
                <a href={`#/${m.id}`} aria-current={active ? "page" : undefined}><m.icon />{m.title}</a>
                {active && m.Sidebar && <div className="within"><m.Sidebar path={path.slice(1)} /></div>}
              </li>
            );
          })}
        </ul>
      )}
      <Subjects />
      <Recents modules={modules} at={path.join("/")} />
      <ul className="menu foot">
        {[["style", "Style and credits"], ["backups", "Backups"]].map(([id, title]) => (
          <li key={id}><a href={`#/${id}`} aria-current={path[0] === id ? "page" : undefined}>{title}</a></li>
        ))}
      </ul>
    </nav>
  );
}

function NewMenu({ modules }: { modules: StudyModule[] }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const actions = modules.flatMap((m) => m.newActions ?? []);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest(".new")) setOpen(false);
    };
    addEventListener("keydown", close);
    addEventListener("pointerdown", close);
    return () => (removeEventListener("keydown", close), removeEventListener("pointerdown", close));
  }, [open]);
  if (!actions.length) return null;
  const run = async (fn: () => void | Promise<void>) => {
    setOpen(false);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="new">
      <Button aria-expanded={open} onClick={() => setOpen(!open)}>+ New</Button>
      {open && <ul className="menu">{actions.map((a) => <li key={a.label}><button onClick={() => run(a.run)}>{a.label}</button></li>)}</ul>}
      {error && <Notice kind="error">{error}</Notice>}
    </div>
  );
}

function Subjects() {
  const subjects = useSubjects();
  const [editing, setEditing] = useState<Subject | "new" | null>(null);
  return (
    <section>
      <h2>Subjects<button className="plus" aria-label="Add a subject" onClick={() => setEditing("new")}>+</button></h2>
      <ul className="menu">
        {subjects.map((s) => <li key={s.id}><button title="Edit" onClick={() => setEditing(s)}>{s.name}</button></li>)}
      </ul>
      <Dialog open={!!editing} title={editing === "new" ? "New subject" : "Edit subject"} onClose={() => setEditing(null)}>
        {editing && <SubjectForm subject={editing === "new" ? null : editing} done={() => setEditing(null)} />}
      </Dialog>
    </section>
  );
}

function SubjectForm({ subject, done }: { subject: Subject | null; done: () => void }) {
  const [name, setName] = useState(subject?.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const attempt = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      done();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void attempt(() => (subject ? editSubject(subject.id, { name }) : addSubject(name)));
  };
  return (
    <form onSubmit={submit}>
      <Field label="Name"><input className="input" autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      {error && <p><Notice kind="error">{error}</Notice></p>}
      <div className="actions">
        <Button type="submit">Save</Button>
        {subject && <Button look="quiet" onClick={() => attempt(() => editSubject(subject.id, { archived: true }))}>Archive</Button>}
      </div>
    </form>
  );
}

function Recents({ modules, at }: { modules: StudyModule[]; at: string }) {
  const [items, setItems] = useState<Recent[]>([]);
  useEffect(() => {
    let live = true;
    const read = () => void Promise.allSettled(modules.map((m) => m.recents?.() ?? [])).then((all) => {
      const list = all.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
      if (live) setItems(list.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8));
    });
    read();
    // A title can also change without a new address.
    const timer = setInterval(() => document.hidden || read(), 20_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [modules, at]);
  if (!items.length) return null;
  return (
    <section>
      <h2>Recent</h2>
      <ul className="menu">{items.map((r) => <li key={r.href}><a href={`#${r.href}`}>{r.title}</a></li>)}</ul>
    </section>
  );
}
