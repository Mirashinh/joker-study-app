import { lazy, Suspense, useEffect } from "react";
import { api } from "../../core/api";
import type { Recent, StudyModule } from "../../core/module";
import { navigate } from "../../core/router";
import { useData } from "../../core/useData";
import { folderHref, parse } from "./address";
import { ChatButton, ChatPanel } from "./ChatPanel";
import { chat, editing, type Folder, follow, pickFiles, useRefresh } from "./data";
import { branches, Dialogs } from "./Dialogs";
import { Drop } from "./Drop";
import "./library.css";
import { Shelf } from "./Shelf";

// PDF.js is heavy: loaded when a document opens
const ReaderPage = lazy(() => import("./ReaderPage").then((m) => ({ default: m.ReaderPage })));

function Main({ path }: { path: string[] }) {
  const place = parse(path);
  const { open } = chat.use();
  useEffect(() => void follow(), []);
  // the chat follows what is open, except right after clicking a citation in it
  useEffect(() => {
    chat.set((c) => ({ ...c, keep: false, scope: c.keep ? c.scope : place.kind === "doc" ? { document: place.id } : place.id !== null ? { folder: place.id } : {} }));
  }, [place.kind, place.id]);
  const doc = place.kind === "doc" ? place : null;
  return (
    <div className={`library ${open ? "with-chat" : ""}`}>
      <div className="library-main">
        {doc ? <Suspense fallback={null}><ReaderPage id={doc.id} page={doc.page} range={doc.range} /></Suspense> : <Shelf folder={place.id} />}
      </div>
      {open && <ChatPanel doc={doc?.id} />}
      <ChatButton small={!!doc} />
      <Drop folder={doc ? null : place.id} />
      <Dialogs />
    </div>
  );
}

function Sidebar({ path }: { path: string[] }) {
  const place = parse(path);
  const { data, reload } = useData<Folder[]>("/library/folders");
  useRefresh(reload);
  if (!data?.length) return null;
  return (
    <ul className="library-tree">
      {branches(data).map((f) => (
        <li key={f.id} style={{ paddingLeft: `${f.depth * 0.8}rem` }}>
          <a href={`#${folderHref(f.id)}`} aria-current={place.kind === "folder" && place.id === f.id ? "page" : undefined}>{f.name}</a>
        </li>
      ))}
    </ul>
  );
}

/** Folder on screen, to file what is added from "New". */
function here(): number | null {
  const [module, ...path] = location.hash.slice(1).split("/").filter(Boolean);
  const place = parse(module === "library" ? path : []);
  return place.kind === "folder" ? place.id : null;
}

const library: StudyModule = {
  id: "library",
  title: "Library",
  order: 3,
  icon: () => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="miter" aria-hidden>
      <path d="M4 4.5 11 3v17l-7 1.5zM11 5.5l5-1.8 4.5 15.2-5 1.7L11 6" /><path d="m6.2 8 2.6-.6M6.2 11.5l2.6-.6" />
    </svg>
  ),
  Main,
  Sidebar,
  newActions: [
    { label: "Import a PDF", run: () => {
      const folder = here();
      pickFiles(folder);
      if (!location.hash.startsWith("#/library")) navigate(folderHref(folder));
    } },
    { label: "Folder", run: () => {
      const parent = here();
      if (!location.hash.startsWith("#/library")) navigate(folderHref(parent));
      editing.set({ kind: "new-folder", parent });
    } },
  ],
  recents: () => api.get<Recent[]>("/library/recents"),
};
export default library;
