import { mediaUrl } from "../../core/session";
import { type DragEvent, useEffect, useState } from "react";
import { api } from "../../core/api";
import { navigate } from "../../core/router";
import { useSubjects } from "../../core/subjects";
import { useData } from "../../core/useData";
import { Bubble, Button, Notice, Portrait, RansomTitle } from "../../ui";
import { docHref, folderHref } from "./address";
import { changed, type Doc, editing, type Passage, pickFiles, progress, type Shelf as Items, useRefresh, useSettled } from "./data";

const ITEM = "application/x-joker-library";

/** Move a dragged document or folder into `folder`. */
async function move(e: DragEvent, folder: number | null) {
  const [kind, id] = e.dataTransfer.getData(ITEM).split(":");
  if (!kind || (kind === "folders" && Number(id) === folder)) return;
  await api.patch(`/library/${kind}/${id}`, kind === "folders" ? { parent_id: folder } : { folder_id: folder });
  changed();
}

/** Content of a folder, or of the whole library, with search. */
export function Shelf({ folder }: { folder: number | null }) {
  const { data, error, reload } = useData<Items>(`/library/items${folder === null ? "" : `?folder=${folder}`}`);
  useRefresh(reload);
  useSettled(data?.documents, reload);
  const [query, setQuery] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const subjects = useSubjects();
  useEffect(() => setQuery(""), [folder]);

  if (!data) return <div className="page">{error && <Notice kind="error" action={<Button small look="dark" onClick={() => navigate("/library")}>Back</Button>}>{error}</Notice>}</div>;
  const here = data.path.at(-1);
  const subject = (id: number | null) => subjects.find((s) => s.id === id)?.name;
  const target = (to: number | null) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(ITEM)) return;
      e.preventDefault();
      e.currentTarget.classList.add("over");
    },
    onDragLeave: (e: DragEvent) => e.currentTarget.classList.remove("over"),
    onDrop: (e: DragEvent) => {
      e.currentTarget.classList.remove("over");
      if (!e.dataTransfer.types.includes(ITEM)) return;
      e.preventDefault();
      setProblem(null);
      move(e, to).catch((x: Error) => setProblem(x.message));
    },
  });
  const empty = !data.folders.length && !data.documents.length;

  return (
    <div className="page library-shelf">
      <header>
        <RansomTitle text={here?.name.slice(0, 28) ?? "Library"} size="clamp(2.2rem, 5vw, 3.8rem)" />
        {here && (
          <nav aria-label="Parent folders" className="library-crumbs">
            <a href="#/library" {...target(null)}>Library</a>
            {data.path.slice(0, -1).map((f) => <a key={f.id} href={`#${folderHref(f.id)}`} {...target(f.id)}>{f.name}</a>)}
            <span aria-current="page">{here.name}</span>
            {subject(here.subject_id) && <em>{subject(here.subject_id)}</em>}
          </nav>
        )}
        <div className="library-bar">
          <Button onClick={() => pickFiles(folder)}>Import a PDF</Button>
          <Button look="quiet" onClick={() => editing.set({ kind: "new-folder", parent: folder })}>New folder</Button>
          {here && <Button look="dark" onClick={() => editing.set({ kind: "folder", folder: here })}>Edit</Button>}
        </div>
      </header>
      {problem && <Notice kind="error">{problem}</Notice>}
      {!(empty && !here) && (
        <div className="on-ink library-search">
          <input className="input" type="search" aria-label="Search documents" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={here ? "Search this folder" : "Search all your documents"} />
        </div>
      )}
      {query.trim() ? <Results query={query} folder={folder} /> : empty ? (
        <div className="library-empty">
          <Portrait image="mascot" alt="Pip" size={170} />
          <Bubble>{here ? "This folder is empty. " : "Nothing here yet. "}Drop your PDFs anywhere on the page, or a whole folder. I read them, you ask the questions.</Bubble>
        </div>
      ) : (
        <>
          {data.folders.length > 0 && (
            <ul className="library-folders">
              {data.folders.map((f) => (
                <li key={f.id} draggable onDragStart={(e) => e.dataTransfer.setData(ITEM, `folders:${f.id}`)} {...target(f.id)}>
                  <a href={`#${folderHref(f.id)}`}><strong>{f.name}</strong>
                    <span>{f.documents ? `${f.documents} document${f.documents === 1 ? "" : "s"}` : "No documents"}{subject(f.subject_id) && `, ${subject(f.subject_id)}`}</span></a>
                  <More name={f.name} onClick={() => editing.set({ kind: "folder", folder: f })} />
                </li>
              ))}
            </ul>
          )}
          {data.documents.length > 0 && (
            <ul className="library-docs">
              {data.documents.map((d) => (
                <li key={d.id} draggable onDragStart={(e) => e.dataTransfer.setData(ITEM, `documents:${d.id}`)}>
                  <a href={`#${docHref(d.id)}`}>
                    <Cover doc={d} />
                    <strong>{d.title}</strong>
                    <DocState doc={d} subject={subject(d.subject_id)} />
                  </a>
                  <More name={d.title} onClick={() => editing.set({ kind: "doc", doc: d })} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

const More = ({ name, onClick }: { name: string; onClick: () => void }) => (
  <button className="library-more" aria-label={`Edit ${name}`} title="Rename, move, delete" onClick={onClick}>⋯</button>
);

function Cover({ doc }: { doc: Doc }) {
  const [missing, setMissing] = useState(false);
  return (
    <span className="library-cover">
      {missing ? <b aria-hidden>PDF</b> : <img src={mediaUrl(`/api/library/documents/${doc.id}/cover?v=${doc.sha.slice(0, 8)}`)} alt="" loading="lazy" draggable={false} onError={() => setMissing(true)} />}
    </span>
  );
}

function DocState({ doc, subject }: { doc: Doc; subject?: string }) {
  const live = progress.use().reading.find((r) => r.id === doc.id);
  if (doc.status === "failed") return <span className="library-bad">{doc.error}</span>;
  if (doc.status === "indexing") {
    const done = live?.done ?? doc.done;
    return <span>Reading {done} of {doc.pages}<progress max={doc.pages} value={done} aria-label="Reading the document" /></span>;
  }
  return <span>{doc.opened_at ? `Page ${doc.last_page} of ${doc.pages}` : `${doc.pages} page${doc.pages === 1 ? "" : "s"}`}{subject && `, ${subject}`}</span>;
}

function Results({ query, folder }: { query: string; folder: number | null }) {
  const [asked, setAsked] = useState(query);
  useEffect(() => {
    const t = setTimeout(() => setAsked(query), 250);
    return () => clearTimeout(t);
  }, [query]);
  const { data, error } = useData<{ results: Passage[] }>(
    `/library/search?limit=20&q=${encodeURIComponent(asked.trim())}${folder === null ? "" : `&folder=${folder}`}`);
  const { meaning } = progress.use();
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!data) return null;
  return (
    <section aria-label="Results">
      {!data.results.length && <p>Nothing found for “{asked}”. Try another word{!meaning.model && ", in the document's language"}.</p>}
      <ul className="library-results">
        {data.results.map((r) => (
          <li key={r.id}><a href={`#${r.href}`}>
            <strong>{r.title}<em>p. {r.page}</em></strong>
            {r.section && <span>{r.section}</span>}
            <p>{r.text.replace(/\s+/g, " ").slice(0, 260)}</p>
          </a></li>
        ))}
      </ul>
    </section>
  );
}
