/** Days written "YYYY-MM-DD", in local time. Computations go through noon UTC: no clock change shifts a day. */
const at = (day: string) => new Date(`${day.slice(0, 10)}T12:00:00Z`);
const write = (d: Date) => d.toISOString().slice(0, 10);

export const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const today = () => localDay(new Date());

export function addDays(day: string, n: number): string {
  const d = at(day);
  d.setUTCDate(d.getUTCDate() + n);
  return write(d);
}

export const daysBetween = (a: string, b: string) => Math.round((at(b).getTime() - at(a).getTime()) / 86_400_000);
/** 0 for Monday. */
export const weekday = (day: string) => (at(day).getUTCDay() + 6) % 7;
export const monday = (day: string) => addDays(day, -weekday(day));

export function addMonths(day: string, n: number): string {
  const d = at(day);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  return write(d);
}

/** Full weeks, Monday to Sunday, covering the month of `day`. */
export function monthGrid(day: string): string[][] {
  const first = `${day.slice(0, 7)}-01`;
  const last = addDays(addMonths(first, 1), -1);
  const weeks: string[][] = [];
  for (let d = monday(first); d <= last; d = addDays(d, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
  return weeks;
}

const long = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const month = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
export const showDay = (day: string) => long.format(at(day));
export const showMonth = (day: string) => month.format(at(day));

export function showDate(value: { start: string; end?: string | null }): string {
  const one = (s: string) => showDay(s) + (s.length > 10 ? ` ${s.slice(11, 16)}` : "");
  return one(value.start) + (value.end ? ` → ${one(value.end)}` : "");
}

const moment = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const showMoment = (iso: string) => moment.format(new Date(iso));
