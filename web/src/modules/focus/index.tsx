import { api } from "../../core/api";
import type { Recent, StudyModule } from "../../core/module";
import { navigate } from "../../core/router";
import { SessionScreen } from "./SessionScreen";
import { SettingsScreen } from "./SettingsScreen";
import { StatsScreen } from "./StatsScreen";
import { useFocus } from "./store";
import { clock, remaining } from "./time";
import "./focus.css";

const Icon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
    <path d="M9 2h6M12 2v4M19 5.5l1.8 1.8M12 10v4.5l3 1.8" />
    <circle cx="12" cy="14" r="8" />
  </svg>
);

function Main({ path }: { path: string[] }) {
  if (path[0] === "stats") return <StatsScreen open={Number(path[1]) || null} />;
  if (path[0] === "settings") return <SettingsScreen />;
  return <SessionScreen />;
}

const LINKS = [["", "Session"], ["stats", "Statistics"], ["settings", "Settings"]] as const;

function Sidebar({ path }: { path: string[] }) {
  const { state, now } = useFocus();
  const s = state?.session;
  return (
    <ul className="menu focus-links">
      {LINKS.map(([id, title]) => (
        <li key={id}>
          <a href={`#/focus${id && `/${id}`}`} aria-current={(path[0] ?? "") === id ? "page" : undefined}>
            {title}{!id && s?.state === "running" && <b className="focus-small-clock">{clock(remaining(s, now))}</b>}
          </a>
        </li>
      ))}
    </ul>
  );
}

export default {
  id: "focus",
  title: "Focus",
  order: 1,
  icon: Icon,
  Main,
  Sidebar,
  newActions: [{ label: "Focus session", run: () => navigate("/focus") }],
  recents: () => api.get<Recent[]>("/focus/recents"),
} satisfies StudyModule;
