import { type FormEvent, useEffect, useState } from "react";
import { api } from "../../core/api";
import { navigate } from "../../core/router";
import { useSubjects } from "../../core/subjects";
import { useData } from "../../core/useData";
import { Button, Dialog, Field, Notice } from "../../ui";
import { folderHref, parse } from "./address";
import { changed, type Editing, editing, type Folder } from "./data";

const TITLES = { "new-folder": "New folder", folder: "Edit folder", doc: "Edit document" };

export function Dialogs() {
  const what = editing.use();
  return (
    <Dialog open={!!what} title={what ? TITLES[what.kind] : ""} onClose={() => editing.set(null)}>
      {what && <Form what={what} />}
    </Dialog>
  );
}

/** Folders in tree order, without the `but` branch. */
export function branches(all: Folder[], but?: number, parent: number | null = null, depth = 0): (Folder & { depth: number })[] {
  return all.filter((f) => f.parent_id === parent && f.id !== but)
    .flatMap((f) => [{ ...f, depth }, ...branches(all, but, f.id, depth + 1)]);
}

function Form({ what }: { what: Editing }) {
  const item = what.kind === "folder" ? what.folder : what.kind === "doc" ? what.doc : null;
  const [name, setName] = useState(what.kind === "folder" ? what.folder.name : what.kind === "doc" ? what.doc.title : "");
  const [place, setPlace] = useState(what.kind === "new-folder" ? what.parent : what.kind === "folder" ? what.folder.parent_id : what.doc.folder_id);
  const [subject, setSubject] = useState(item?.subject_id ?? null);
  const [error, setError] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const { data: folders } = useData<Folder[]>("/library/folders");
  const subjects = useSubjects();
  const url = what.kind === "folder" ? `/library/folders/${what.folder.id}` : what.kind === "doc" ? `/library/documents/${what.doc.id}` : "/library/folders";

  const attempt = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      changed();
      editing.set(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    const body = what.kind === "doc" ? { title: name, folder_id: place, subject_id: subject } : { name, parent_id: place, subject_id: subject };
    void attempt(() => (what.kind === "new-folder" ? api.post(url, body) : api.patch(url, body)));
  };
  const remove = () => attempt(async () => {
    await api.delete(url);
    const at = parse(location.hash.split("/").slice(2));
    if (at.kind === (what.kind === "doc" ? "doc" : "folder") && at.id === item?.id) navigate(folderHref(place));
  });

  if (sure) return <Sure what={what} error={error} back={() => setSure(false)} remove={remove} />;
  return (
    <form onSubmit={save} className="library-form">
      <Field label="Name"><input className="input" autoFocus required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="In">
        <select className="input" value={place ?? ""} onChange={(e) => setPlace(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Library</option>
          {branches(folders ?? [], what.kind === "folder" ? what.folder.id : undefined).map((f) => (
            <option key={f.id} value={f.id}>{"\u2003".repeat(f.depth + 1)}{f.name}</option>))}
        </select>
      </Field>
      <Field label="Subject">
        <select className="input" value={subject ?? ""} onChange={(e) => setSubject(e.target.value ? Number(e.target.value) : null)}>
          <option value="">None</option>
          {subject !== null && !subjects.some((s) => s.id === subject) && <option value={subject}>Archived subject</option>}
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Field>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="actions">
        <Button type="submit">Save</Button>
        {item && <Button look="quiet" onClick={() => (setError(null), setSure(true))}>Delete</Button>}
      </div>
    </form>
  );
}

function Sure({ what, error, back, remove }: { what: Editing; error: string | null; back: () => void; remove: () => void }) {
  const [inside, setInside] = useState<{ documents: number; folders: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const folder = what.kind === "folder" ? what.folder : null;
  useEffect(() => {
    if (folder) api.get<{ documents: number; folders: number }>(`/library/folders/${folder.id}/content`).then(setInside, (e: Error) => setProblem(e.message));
  }, [folder]);
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return (
    <div className="library-form">
      {folder ? (
        <p>{inside ? <>Delete “{folder.name}” and everything in it: <strong>{count(inside.documents, "document")}</strong> and {count(inside.folders, "sous-dossier")}?</> : "Counting what it contains…"}</p>
      ) : what.kind === "doc" && <p>Delete “{what.doc.title}” from the library?</p>}
      <p className="muted">Highlights and chats go with it. Only a backup can bring them back. Your original file is not touched.</p>
      {(error ?? problem) && <Notice kind="error">{error ?? problem}</Notice>}
      <div className="actions">
        <Button autoFocus look="quiet" onClick={back}>Keep</Button>
        <Button disabled={!!folder && !inside} onClick={remove}>Delete</Button>
      </div>
    </div>
  );
}
