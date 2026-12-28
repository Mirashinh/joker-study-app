import { profileKey } from "../../core/session";
import { useEffect, useSyncExternalStore } from "react";
import { api, type ApiError } from "../../core/api";
import { navigate } from "../../core/router";
import { type Body, type Draft, PageSaver } from "./saver";
import { type Page, pageHref, type PageRef, type StoredBlock, type TreePage } from "./types";

/** Value shared between components. */
class Shared<T> {
  private listeners = new Set<() => void>();
  constructor(public value: T) {}
  set(value: T) {
    this.value = value;
    this.listeners.forEach((fn) => fn());
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  get = () => this.value;
}

const useShared = <T,>(s: Shared<T>) => useSyncExternalStore(s.subscribe, s.get);

// --- tabs

const TAB = Math.random().toString(36).slice(2, 10);
const lockName = (tab: string) => profileKey(`joker-notes-onglet-${tab}`);
void navigator.locks?.request(lockName(TAB), () => new Promise(() => {}));

type News = { kind: "tree" } | { kind: "page"; id: number; rev: number } | { kind: "database"; id: number };
const channel = new BroadcastChannel(profileKey("joker-notes"));
const news = new Set<(n: News) => void>();
channel.onmessage = (e: MessageEvent<News>) => {
  if (e.data.kind === "tree") void loadTree();
  news.forEach((fn) => fn(e.data));
};
/** Tell the other tabs, and the other open screens here if `here`. */
export function announce(n: News, here = false) {
  channel.postMessage(n);
  if (here) news.forEach((fn) => fn(n));
}
export function useNews(fn: (n: News) => void) {
  useEffect(() => {
    news.add(fn);
    return () => void news.delete(fn);
  }, [fn]);
}

// --- tree and page names

const tree = new Shared<{ pages: TreePage[] | null; error: string | null }>({ pages: null, error: null });
/** null: deleted page. */
const names = new Shared<ReadonlyMap<number, (PageRef & { trashed: boolean }) | null>>(new Map());
let wanted = new Set<number>();

export async function loadTree() {
  try {
    const pages = await api.get<TreePage[]>("/notes/tree");
    tree.set({ pages, error: null });
    remember(pages.map((p) => ({ id: p.id, title: p.title, icon: p.icon, kind: p.kind, trashed: false })));
    const others = [...names.value.keys()].filter((id) => !pages.some((p) => p.id === id));
    if (others.length) await fetchNames(others);
  } catch (e) {
    tree.set({ ...tree.value, error: (e as Error).message });
  }
}

function remember(refs: (PageRef & { trashed: boolean })[]) {
  names.set(new Map([...names.value, ...refs.map((r) => [r.id, r] as const)]));
}

async function fetchNames(ids: number[]) {
  for (let i = 0; i < ids.length; i += 300) {
    const part = ids.slice(i, i + 300);
    try {
      const found = await api.get<(PageRef & { trashed: boolean })[]>(`/notes/titles?ids=${part.join(",")}`);
      names.set(new Map([...names.value, ...part.map((id) => [id, found.find((f) => f.id === id) ?? null] as const)]));
    } catch {
      // Server down: the name will be asked again on the next display.
    }
  }
}

/** Name and icon of a linked page, up to date after a rename. undefined while loading, null if it no longer exists. */
export function usePageRef(id: number) {
  const ref = useShared(names).get(id);
  useEffect(() => {
    if (ref !== undefined || !id) return;
    if (!wanted.size) {
      setTimeout(() => {
        const ids = [...wanted];
        wanted = new Set();
        void fetchNames(ids);
      }, 20);
    }
    wanted.add(id);
  }, [id, ref]);
  return id ? ref : null;
}

export const useTree = () => useShared(tree);
export const treePages = () => tree.value.pages ?? [];

/** Change the name shown everywhere, without waiting for the server. */
export function showName(id: number, change: Partial<Pick<TreePage, "title" | "icon" | "favourite">>) {
  if (tree.value.pages) tree.set({ ...tree.value, pages: tree.value.pages.map((p) => (p.id === id ? { ...p, ...change } : p)) });
  const known = names.value.get(id);
  if (known) names.set(new Map([...names.value, [id, { ...known, ...change }]]));
}

async function treeChanged() {
  await loadTree();
  announce({ kind: "tree" });
}

// --- page actions

export type PagePatch = Partial<Pick<Page, "title" | "icon" | "cover" | "favourite" | "full_width" | "small_text" | "subject_id">>;

export const readPage = (id: number) => api.get<Page>(`/notes/pages/${id}`);

export async function patchPage(id: number, change: PagePatch) {
  await api.patch(`/notes/pages/${id}`, change);
  if ("title" in change || "icon" in change || "favourite" in change) {
    showName(id, change);
    void treeChanged();
  }
}

export async function createPage(body: { title?: string; parent_id?: number | null; kind?: "page" | "database"; content?: StoredBlock[] } = {}) {
  const page = await api.post<Page>("/notes/pages", body);
  await treeChanged();
  return page;
}

export async function newPage(kind: "page" | "database" = "page", parent_id: number | null = null) {
  const page = await createPage({ kind, parent_id });
  navigate(pageHref(page.id));
}

export async function movePage(id: number, to: { parent_id: number | null; after_id: number | null; first: boolean }) {
  try {
    await api.post(`/notes/pages/${id}/move`, to);
  } finally {
    await treeChanged();
  }
}

export async function duplicatePage(id: number) {
  await savers.get(id)?.flush();
  const copy = await api.post<{ id: number }>(`/notes/pages/${id}/duplicate`);
  await treeChanged();
  return copy.id;
}

export async function trashPage(id: number) {
  await savers.get(id)?.flush();
  await api.delete(`/notes/pages/${id}`);
  await treeChanged();
}

export async function restorePage(id: number) {
  await api.post(`/notes/pages/${id}/restore`);
  await treeChanged();
}

export async function erasePage(id: number) {
  await api.delete(`/notes/trash/${id}`);
  clearDrafts(id);
  await treeChanged();
}

export async function uploadFile(file: File) {
  const form = new FormData();
  form.append("file", file);
  return api.upload<{ url: string; name: string }>("/notes/files", form);
}

// --- local copies of unsaved text

const PREFIX = profileKey("joker-notes-copie:");
const draftKey = (page: number, tab: string) => `${PREFIX}${page}:${tab}`;

function writeDraft(draft: Draft): boolean {
  try {
    localStorage.setItem(draftKey(draft.page, TAB), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

function drafts(): { key: string; tab: string; draft: Draft }[] {
  return Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).flatMap((key) => {
    try {
      return [{ key, tab: key.split(":").at(-1)!, draft: JSON.parse(localStorage.getItem(key)!) as Draft }];
    } catch {
      return [];
    }
  }).sort((a, b) => a.draft.at.localeCompare(b.draft.at));
}

const clearDrafts = (page: number) => drafts().filter((d) => d.draft.page === page).forEach((d) => localStorage.removeItem(d.key));

/** Copies left by closed tabs. Those of a tab still open belong to it. */
async function orphans() {
  const all = drafts();
  if (!all.length) return [];
  const held = new Set((await navigator.locks?.query())?.held?.map((l) => l.name));
  return all.filter((d) => d.tab !== TAB && !held.has(lockName(d.tab)));
}

const sendBody = (page: number, body: Body & { rev: number; keep?: boolean }) => api.put<{ rev: number }>(`/notes/pages/${page}/body`, body);

/** Send the texts left on this device. On conflict, the copy waits for its page to be opened. */
async function recover() {
  for (const { key, draft } of await orphans()) {
    const { page, rev, title, content } = draft;
    try {
      await sendBody(page, { rev, title, content });
      localStorage.removeItem(key);
    } catch (e) {
      const status = (e as ApiError).status;
      if (status === 404) localStorage.removeItem(key); // page permanently deleted
      if (status === 0) return;
    }
  }
}
let recovering: Promise<void> | null = null;
export const recovered = () => (recovering ??= recover().finally(() => (recovering = null)));

// --- saving

const savers = new Map<number, PageSaver>();
const links = {
  send: sendBody,
  read: readPage,
  writeDraft,
  clearDraft: (page: number) => localStorage.removeItem(draftKey(page, TAB)),
  onSaved: (page: number, rev: number) => announce({ kind: "page", id: page, rev }, true),
};

/**
 * Page ready to be edited, with its saver. Text left in a local copy is picked up:
 * if the page changed in the meantime, the saver starts in conflict and the user chooses.
 */
export async function openPage(id: number): Promise<{ page: Page; saver: PageSaver }> {
  await recovered();
  const page = await readPage(id);
  const saver = savers.get(id) ?? new PageSaver(id, page.rev, links);
  savers.set(id, saver);
  if (!saver.busy) {
    saver.rev = page.rev;
    const left = (await orphans()).filter((d) => d.draft.page === id);
    const last = left.pop();
    for (const d of left) {
      await keepInHistory(id, d.draft.title ?? page.title, d.draft.content ?? page.content);
      localStorage.removeItem(d.key);
    }
    if (last) {
      const { title, content } = last.draft;
      saver.change({ ...(title === undefined ? {} : { title }), ...(content ? { content: () => content } : {}) });
      saver.rev = last.draft.rev;
      saver.keepDraft();
      localStorage.removeItem(last.key);
      await saver.flush();
    }
  }
  const mine = saver.busy ? saver.unsaved() : {};
  return { page: { ...page, title: mine.title ?? page.title, content: mine.content ?? page.content }, saver };
}

export const keepInHistory = (id: number, title: string, content: StoredBlock[]) =>
  api.post(`/notes/pages/${id}/versions`, { title, content });

addEventListener("pagehide", () => savers.forEach((s) => s.keepDraft()));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") savers.forEach((s) => s.keepDraft());
});
