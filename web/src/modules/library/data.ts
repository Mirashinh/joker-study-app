import { useEffect, useSyncExternalStore } from "react";
import { api } from "../../core/api";

export interface Folder { id: number; name: string; parent_id: number | null; subject_id: number | null; documents: number }
export interface Doc {
  id: number; sha: string; title: string; folder_id: number | null; subject_id: number | null; size: number; pages: number;
  status: "indexing" | "ready" | "failed"; error: string | null; done: number; doubtful: number[]; last_page: number; opened_at: string | null;
}
export interface Shelf { path: Folder[]; folders: Folder[]; documents: Doc[] }
export type Rect = [number, number, number, number];
export type Color = "jaune" | "rouge" | "cyan" | "vert";
export interface Highlight { id: number; document_id: number; page: number; color: Color; note: string; text: string; rects: Rect[] }
export interface PageText { text: string; ocr: boolean; doubtful: boolean; lines: { words: { s: number; t: string; b: Rect }[] }[] }
export interface Passage { id: number; document_id: number; title: string; page: number; section: string; text: string; href: string }
export interface Progress {
  reading: { id: number; title: string; pages: number; done: number }[];
  meaning: { model: string | null; done: number; total: number };
}

/** Value shared between the module's screens (sidebar, page, chat). */
export function cell<T>(value: T) {
  const listeners = new Set<() => void>();
  const get = () => value;
  const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
  return {
    get,
    set(next: T | ((old: T) => T)) {
      value = typeof next === "function" ? (next as (old: T) => T)(value) : next;
      listeners.forEach((fn) => fn());
    },
    use: () => useSyncExternalStore(subscribe, get),
  };
}

/** Increases when the library changes: lists reload. */
export const revision = cell(0);
export const changed = () => revision.set((n) => n + 1);

/** Run `reload` on every library change. */
export function useRefresh(reload: () => Promise<void>) {
  const turn = revision.use();
  useEffect(() => {
    if (turn) void reload();
  }, [turn, reload]);
}

// --- background reading

export const progress = cell<Progress>({ reading: [], meaning: { model: null, done: 0, total: 0 } });
let timer: ReturnType<typeof setTimeout> | undefined;

/** Follow PDF reading while some remain, then stop. */
export async function follow() {
  clearTimeout(timer);
  const before = progress.get().reading.length;
  try {
    const now = await api.get<Progress>("/library/progress");
    progress.set(now);
    if (now.reading.length !== before) changed();
    if (now.reading.length) timer = setTimeout(follow, 1000);
  } catch {
    timer = setTimeout(follow, 5000); // the app's banner already says the server is not responding
  }
}

/** A document shown as "reading" that the server has already finished: reload the list. */
export function useSettled(docs: Doc[] | undefined, reload: () => Promise<void>) {
  const { reading } = progress.use();
  const late = docs?.some((d) => d.status === "indexing" && !reading.some((r) => r.id === d.id));
  useEffect(() => {
    if (!late) return;
    const t = setTimeout(() => void Promise.all([follow(), reload()]), 600);
    return () => clearTimeout(t);
  }, [late, docs, reload]);
}

// --- import

export interface Import { key: number; name: string; state: "waiting" | "sending" | "done" | "known" | "error"; error?: string; doc?: Doc }
export interface Incoming { file: File; path: string }

export const imports = cell<Import[]>([]);
const MAX = 500 * 1024 * 1024;
const queue: { key: number; item: Incoming; folder: number | null }[] = [];
let next = 0;
let running = false;

const mark = (key: number, change: Partial<Import>) => imports.set((all) => all.map((i) => (i.key === key ? { ...i, ...change } : i)));
const leaving = (e: BeforeUnloadEvent) => e.preventDefault();

/** Send files one by one. An error on one file does not stop the others. */
export async function importFiles(files: Incoming[], folder: number | null) {
  if (!files.length) return;
  const added = files.map((item) => ({ key: next++, item, folder }));
  imports.set((all) => [...all, ...added.map(({ key, item }) => ({ key, name: item.file.name, state: "waiting" as const }))]);
  queue.push(...added);
  if (running) return;
  running = true;
  addEventListener("beforeunload", leaving);
  for (let job = queue.shift(); job; job = queue.shift()) {
    const { key, item } = job;
    if (!/\.pdf$/i.test(item.file.name)) mark(key, { state: "error", error: "This file is not a PDF." });
    else if (item.file.size > MAX) mark(key, { state: "error", error: "This file is too large. The maximum is 500 MB." });
    else {
      mark(key, { state: "sending" });
      const form = new FormData();
      form.append("path", item.path);
      if (job.folder !== null) form.append("folder_id", String(job.folder));
      form.append("file", item.file);
      try {
        const doc = await api.upload<Doc & { duplicate: boolean }>("/library/documents", form);
        mark(key, { state: doc.duplicate ? "known" : "done", doc });
        changed();
        void follow();
      } catch (e) {
        mark(key, { state: "error", error: (e as Error).message });
      }
    }
  }
  running = false;
  removeEventListener("beforeunload", leaving);
}

/** Open the system file picker. Call from a click. */
export function pickFiles(folder: number | null) {
  const input = document.createElement("input");
  Object.assign(input, { type: "file", multiple: true, accept: "application/pdf,.pdf" });
  input.onchange = () => void importFiles([...(input.files ?? [])].map((file) => ({ file, path: file.name })), folder);
  input.click();
}

/** Dropped files, folders included. Entries must be read before the event ends. */
export async function dropped(data: DataTransfer): Promise<Incoming[]> {
  const entries = [...data.items].filter((i) => i.kind === "file").map((i) => i.webkitGetAsEntry());
  const loose = [...data.files];
  const out: Incoming[] = [];
  const walk = async (entry: FileSystemEntry, at: string) => {
    if (entry.name.startsWith(".")) return;
    if (entry.isFile) {
      const file = await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no));
      out.push({ file, path: at + entry.name });
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) { // the browser returns 100 entries at a time
      const part = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
      if (!part.length) return;
      for (const e of part) await walk(e, `${at}${entry.name}/`);
    }
  };
  if (entries.every((e) => e === null)) return loose.map((file) => ({ file, path: file.name }));
  for (const e of entries) if (e) await walk(e, "");
  return out;
}

// --- dialogs and chat

export type Editing = { kind: "new-folder"; parent: number | null } | { kind: "folder"; folder: Folder } | { kind: "doc"; doc: Doc };
export const editing = cell<Editing | null>(null);

export interface Scope { document?: number; folder?: number }
/** `quote`: passage to comment on, placed in the input. `keep`: a citation was just opened, the thread stays. */
export const chat = cell<{ open: boolean; scope: Scope; keep: boolean; quote: string }>({ open: false, scope: {}, keep: false, quote: "" });
/** An address already shown triggers nothing: this signal asks to go there again. */
export const jump = cell(0);
