import { useSyncExternalStore } from "react";
import { api } from "../../core/api";
import type { SceneSource } from "../../ui/StudyScene";
import { canChime, chime, unlock } from "./chime";
import { clock, justEnded, type Phase, phase, remaining, type Timed } from "./time";

export interface Category { id: number; name: string; color: string; subject_id: number | null; archived: boolean }
export interface Settings {
  focus_minutes: number; short_minutes: number; long_minutes: number; long_every: number; scene: SceneSource; animation: boolean;
}
export type Rest = "short" | "long";
export interface Session extends Timed {
  id: number; rest: Rest | null; intention: string; day: string; note: string; corrected_minutes: number | null;
  category: { id: number; name: string; color: string } | null;
  net_s: number; counted_s: number; max_minutes: number; early: boolean;
}
export interface State {
  session: Session | null;
  undo: { id: number; until: string } | null;
  next_break: { kind: Rest; done: number; every: number };
  settings: Settings;
  categories: Category[];
  last_category_id: number | null;
}
interface View { state: State | null; error: string | null; now: number; muted: boolean; busy: boolean }

/**
 * Outside React: the tab title and the signal must work even when another module is shown.
 * The displayed time is recomputed on every tick, never counted.
 */
let view: View = { state: null, error: null, now: Date.now(), muted: false, busy: false };
const listeners = new Set<() => void>();
const others = new BroadcastChannel("joker-focus");
let worker: Worker | null = null;
let before: { id: number; left: number } | null = null;
let lastBeat = Date.now();
let turn = 0;
let titled: string | null = null;

function set(change: Partial<View>) {
  view = { ...view, ...change };
  listeners.forEach((fn) => fn());
}

function title(text: string | null) {
  if (text === null) {
    if (titled !== null) document.title = titled;
    titled = null;
    return;
  }
  titled ??= document.title;
  if (document.title !== text) document.title = text;
}

const TITLES: Record<Phase, string> = {
  focus: "Focus", over: "Overtime", break: "Break", "break-over": "Break over", ready: "", review: "",
};

/** Two windows open: only one rings, among those allowed to. */
function ring(id: number) {
  const key = "joker-focus-chime";
  if (!canChime() || localStorage.getItem(key) === String(id)) return;
  localStorage.setItem(key, String(id));
  chime();
}

function beat() {
  const now = Date.now();
  const slept = now - lastBeat > 5000;
  lastBeat = now;
  if (slept) void refresh();
  const s = view.state?.session;
  if (s?.state !== "running") {
    before = null;
    title(null);
    return;
  }
  const left = remaining(s, now);
  if (!slept && justEnded(before?.id === s.id ? before.left : null, left)) ring(s.id);
  before = { id: s.id, left };
  const text = clock(left);
  title(`${text} · ${s.paused_since ? "Paused" : TITLES[phase(s, now)]}`);
  const muted = !canChime();
  if (text !== clock(remaining(s, view.now)) || muted !== view.muted) set({ now, muted });
}

function apply(state: State) {
  set({ state, error: null, now: Date.now() });
  if (state.session?.state !== "running") {
    worker?.terminate();
    worker = null;
  } else if (!worker) {
    lastBeat = Date.now();
    worker = new Worker(new URL("./tick.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = beat;
  }
  beat();
}

export async function refresh() {
  const mine = ++turn;
  try {
    const state = await api.get<State>("/focus/state");
    if (mine === turn) apply(state);
  } catch (e) {
    if (mine === turn) set({ error: (e as Error).message });
  }
}

/** Send an action. If refused, the screen first returns to the real state, then shows the message. */
async function send(run: () => Promise<State>): Promise<boolean> {
  if (view.busy) return false;
  set({ busy: true });
  turn++;
  try {
    const state = await run();
    turn++;
    apply(state);
    others.postMessage(0);
    return true;
  } catch (e) {
    await refresh();
    set({ error: (e as Error).message });
    return false;
  } finally {
    set({ busy: false });
  }
}

export const start = (body: { intention: string; category_id: number | null; minutes: number }) => {
  unlock();
  return send(() => api.post<State>("/focus/start", body));
};
export const act = (id: number, action: "pause" | "resume" | "end" | "abandon" | "undo") => {
  unlock();
  return send(() => api.post<State>(`/focus/sessions/${id}/${action}`));
};
export const finish = (id: number, body: { note: string; corrected_minutes: number | null; rest: Rest | null }) => {
  unlock();
  return send(() => api.post<State>(`/focus/sessions/${id}/finish`, body));
};
export const saveSettings = (settings: Settings) => send(() => api.put<State>("/focus/settings", settings));

/** After a change made elsewhere than through `send` (categories, history). */
export async function changed() {
  await refresh();
  others.postMessage(0);
}

others.onmessage = () => void refresh();
addEventListener("focus", () => void refresh());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refresh();
});
// After a reload, the first gesture on the page turns the sound back on.
const gesture = () => {
  if (view.state?.session?.state === "running" && !canChime()) unlock();
};
addEventListener("pointerdown", gesture);
addEventListener("keydown", gesture);
void refresh();

export const useFocus = () =>
  useSyncExternalStore((fn) => (listeners.add(fn), () => void listeners.delete(fn)), () => view);
