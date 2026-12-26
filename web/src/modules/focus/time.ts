/** Time computations, stateless: everything starts from the times recorded by the server. */
export interface Timed {
  kind: "focus" | "break";
  state: "running" | "review" | "done";
  planned_s: number;
  started_at: string;
  ended_at: string | null;
  paused_since: string | null;
  paused_s: number;
}

export type Phase = "ready" | "focus" | "over" | "review" | "break" | "break-over";

/** Delay beyond which the signal makes no sense (Mac asleep). */
const LATE_S = 5;

export function elapsed(s: Timed, now: number): number {
  const end = s.paused_since ?? s.ended_at;
  return Math.max(0, ((end ? Date.parse(end) : now) - Date.parse(s.started_at)) / 1000 - s.paused_s);
}

export const remaining = (s: Timed, now: number) => s.planned_s - elapsed(s, now);

export function phase(s: Timed | null, now: number): Phase {
  if (!s) return "ready";
  if (s.state !== "running") return "review";
  const over = remaining(s, now) <= 0;
  return s.kind === "focus" ? (over ? "over" : "focus") : over ? "break-over" : "break";
}

const two = (n: number) => String(n).padStart(2, "0");

/** Time left, then "+mm:ss" once past. */
export function clock(left: number): string {
  const s = left > 0 ? Math.ceil(left) : Math.floor(-left);
  const text = s < 6000
    ? `${two(Math.floor(s / 60))}:${two(s % 60)}`
    : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
  return left > 0 ? text : `+${text}`;
}

export function duration(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${two(m % 60)}` : `${m / 60} h`;
}

/** True when crossing zero, if seen live. `before` is null right after loading. */
export const justEnded = (before: number | null, left: number) =>
  before !== null && before > 0 && left <= 0 && left > -LATE_S;
