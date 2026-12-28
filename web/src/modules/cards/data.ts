import { mediaUrl as sessionMediaUrl, profileKey } from "../../core/session";
import { useSyncExternalStore } from "react";
import { api } from "../../core/api";
import type { CardSource } from "../../core/cards";

export interface Deck {
  id: number; name: string; full_name: string; new: number; learn: number; review: number; total: number;
  filtered: boolean; subject_id: number | null; children: Deck[];
}
export interface Rendered { id: number; note_id: number; question: string; answer: string; css: string; ord: number; typed: boolean; source: CardSource | null }
export interface ReviewState {
  deck: { id: number; name: string; filtered: boolean };
  counts: { new: number; learn: number; review: number };
  undo: string | null;
  card: (Rendered & { queue: "new" | "learn" | "review"; intervals: string[]; flag: number; marked: boolean }) | null;
  done: { more_new: boolean; more_review: boolean; buried: boolean; next_learn_secs: number | null } | null;
  leech?: boolean;
}
export type Kind = "basic" | "reversed" | "optional" | "typing" | "cloze" | "occlusion" | "other";
export interface NoteType {
  id: number; name: string; kind: Kind; cloze: boolean; css: string; fields: string[];
  templates: { name: string; front: string; back: string }[];
}
export interface Row {
  id: number; note_id: number; text: string; deck: string; due: string; interval: string; template: string; kind: Kind;
  tags: string[]; flag: number; suspended: boolean; buried: boolean;
}
export interface Proposal { id: number; front: string; back: string; at: string; source: CardSource | null }

/** Body of a Cards subpage, at #/cards/... */
export const to = (...parts: (string | number)[]) => `#/cards/${parts.map(encodeURIComponent).join("/")}`;
export const go = (...parts: (string | number)[]) => void (location.hash = to(...parts));

export const flatten = (decks: Deck[]): Deck[] => decks.flatMap((d) => [d, ...flatten(d.children)]);
export const leaf = (name: string) => name.split("::").at(-1)!;
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

export const LABELS: Partial<Record<Kind, string>> = {
  basic: "Basic", reversed: "Both directions", cloze: "Cloze", occlusion: "Image occlusion",
};
export const typeLabel = (t: NoteType) => LABELS[t.kind] ?? t.name;
export const FLAGS = ["None", "Red", "Orange", "Green", "Blue", "Pink", "Turquoise", "Purple"];

export const mediaUrl = (name: string) => sessionMediaUrl(`/api/cards/media/${encodeURIComponent(name)}`);
export async function uploadImage(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  return (await api.upload<{ name: string }>("/cards/media", form)).name;
}

export const bulk = (ids: number[], action: string, value?: string | number) =>
  api.post<{ changed: number; undo: string | null }>("/cards/bulk", { ids, action, value });

/** Number of pending suggestions, shared with the sidebar. */
let waiting = 0;
const listeners = new Set<() => void>();
export async function refreshInbox() {
  waiting = (await api.get<{ count: number }>("/cards/proposals/count")).count;
  listeners.forEach((fn) => fn());
}
export const useInbox = () => useSyncExternalStore((fn) => (listeners.add(fn), () => void listeners.delete(fn)), () => waiting);

/** Remember a small screen choice (last deck, last type). */
export const remember = {
  get: (key: string) => { try { return localStorage.getItem(profileKey(`cards.${key}`)); } catch { return null; } },
  set: (key: string, value: string | number) => { try { localStorage.setItem(profileKey(`cards.${key}`), String(value)); } catch { /* no memory, no harm */ } },
};
