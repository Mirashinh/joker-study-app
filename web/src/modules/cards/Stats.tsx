import { useState } from "react";
import { useData } from "../../core/useData";
import { Field, Panel } from "../../ui";
import { type Deck, flatten, go, plural } from "./data";
import { ErrorLine, Page } from "./parts";

interface Kept { passed: number; failed: number }
interface Data {
  days: number; overdue: number; due: number[]; reviews: { day: number; learn: number; review: number }[];
  retention: Record<"today" | "week" | "month" | "year", Kept>;
  cards: Record<"new" | "learn" | "young" | "mature" | "suspended" | "buried", number>;
}
const PERIODS = [["today", "Today"], ["week", "7 days"], ["month", "30 days"], ["year", "1 an"]] as const;
const CARDS = [["new", "New"], ["learn", "Learning"], ["young", "Young"], ["mature", "Mature"], ["suspended", "Suspended"], ["buried", "Buried"]] as const;

const date = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
};

export function Stats({ deckId }: { deckId: number | null }) {
  const [days, setDays] = useState(30);
  const decks = flatten(useData<Deck[]>("/cards/decks").data ?? []);
  const { data, error } = useData<Data>(`/cards/stats?days=${days}${deckId ? `&deck_id=${deckId}` : ""}`);
  return (
    <Page title="Statistics">
      <div className="cards-pair on-ink">
        <Field label="Deck"><select className="input" value={deckId ?? ""} onChange={(e) => (e.target.value ? go("stats", e.target.value) : go("stats"))}>
          <option value="">All</option>{decks.map((d) => <option key={d.id} value={d.id}>{d.full_name.replaceAll("::", " › ")}</option>)}
        </select></Field>
        <Field label="Period"><select className="input" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option></select></Field>
      </div>
      <ErrorLine text={error} />
      {data && <>
        <Panel flat>
          <h2>True retention</h2>
          <p className="muted">Share of successful reviews, excluding first learning.</p>
          <dl className="cards-tiles">{PERIODS.map(([k, label]) => {
            const { passed, failed } = data.retention[k], all = passed + failed;
            return <div key={k}><dt>{label}</dt><dd>{all ? `${Math.round((passed / all) * 100)} %` : "–"}</dd><small>{all ? `${passed} of ${all}` : "no reviews"}</small></div>;
          })}</dl>
        </Panel>
        <Chart title="Cards due" note={`${plural(data.due.reduce((a, b) => a + b, 0), "card due", "cards due")} of ${data.days} days${data.overdue ? `, ${data.overdue} overdue` : ""}.`}
          days={data.due.map((n, i) => ({ label: i ? date(i) : "Today", values: [n] }))} series={["Due"]} />
        <Chart title="Reviews per day" note={`${plural(data.reviews.reduce((a, r) => a + r.learn + r.review, 0), "answer")} of ${data.days} days.`}
          days={data.reviews.map((r) => ({ label: r.day ? date(r.day) : "Today", values: [r.review, r.learn] }))} series={["Review", "Learning"]} />
        <Panel flat><h2>Your cards</h2><dl className="cards-tiles">{CARDS.map(([k, label]) => <div key={k}><dt>{label}</dt><dd>{data.cards[k].toLocaleString("en-GB")}</dd></div>)}</dl></Panel>
      </>}
    </Page>
  );
}

const nice = (max: number) => {
  const size = 10 ** Math.floor(Math.log10(Math.max(1, max)));
  return Math.max(4, [1, 2, 4, 6, 8, 10].map((n) => n * size).find((n) => n >= max)!);
};

/** Stacked bars, one per day. The table below holds the same values. */
function Chart({ title, note, days, series }: { title: string; note: string; days: { label: string; values: number[] }[]; series: string[] }) {
  const [over, setOver] = useState<number | null>(null);
  const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
  const top = nice(Math.max(...days.map((d) => sum(d.values))));
  const said = (d: { label: string; values: number[] }) => `${d.label}: ${series.length > 1 ? d.values.map((v, i) => `${series[i]!.toLowerCase()} ${v}`).join(", ") : d.values[0]}`;
  return (
    <Panel flat className="cards-chart">
      <h2>{title}</h2>
      <p className="muted">{note}</p>
      {series.length > 1 && <p className="cards-legend">{series.map((s, i) => <span key={s} className={`s${i}`}>{s}</span>)}</p>}
      <div className="cards-plot" onMouseLeave={() => setOver(null)} aria-hidden>
        <span className="y">{top}</span><span className="y mid">{top / 2}</span>
        {days.map((d, i) => (
          <div key={i} className={over === i ? "over" : ""} onMouseEnter={() => setOver(i)}>
            {d.values.map((v, k) => v > 0 && <i key={k} className={`s${k}`} style={{ height: `${(v / top) * 100}%` }} />)}
          </div>
        ))}
      </div>
      <p className="cards-axis" aria-hidden><span>{days[0]!.label}</span><b>{over !== null && said(days[over]!)}</b><span>{days.at(-1)!.label}</span></p>
      <details><summary>Values</summary>
        <table><thead><tr><th>Day</th>{series.map((s) => <th key={s}>{s}</th>)}</tr></thead>
          <tbody>{days.filter((d) => sum(d.values)).map((d) => <tr key={d.label}><th>{d.label}</th>{d.values.map((v, i) => <td key={i}>{v}</td>)}</tr>)}</tbody></table>
      </details>
    </Panel>
  );
}
