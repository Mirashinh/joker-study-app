import { lazy, Suspense } from "react";
import { api } from "../../core/api";
import type { StudyModule } from "../../core/module";
import { Sidebar } from "./Sidebar";
import { newPage } from "./store";
import { pageHref, titleOf, type PageRef } from "./types";
import "./notes.css";

// The editor is heavy: it is only loaded when the module opens.
const Main = lazy(() => import("./Main"));

const notes: StudyModule = {
  id: "notes",
  title: "Notes",
  order: 4,
  icon: () => (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M4 2.5 17 1l3.5 3.8L19 22l-14 1zM7 8l9-.8.1-1.7L7 6.3zm.1 4.2 8.7-.6.1-1.7-8.8.6zm.2 4.2 5.2-.4.1-1.7-5.3.4z" fillRule="evenodd" /></svg>
  ),
  Main: ({ path }) => <Suspense fallback={<p className="notes-loading notes-first">Opening notes…</p>}><Main path={path} /></Suspense>,
  Sidebar,
  newActions: [
    { label: "Page", run: () => newPage("page") },
    { label: "Database", run: () => newPage("database") },
  ],
  recents: async () => (await api.get<(PageRef & { updated_at: string })[]>("/notes/recent"))
    .map((p) => ({ title: titleOf(p), href: pageHref(p.id), at: p.updated_at })),
};

export default notes;
