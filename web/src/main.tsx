import "@fontsource/abril-fatface/latin.css";
import "@fontsource/anton/latin.css";
import "@fontsource/archivo-black/latin.css";
import "@fontsource/barlow-condensed/latin-600-italic.css";
import "@fontsource/barlow-condensed/latin-700-italic.css";
import "@fontsource/barlow/latin-400.css";
import "@fontsource/barlow/latin-400-italic.css";
import "@fontsource/barlow/latin-500.css";
import "@fontsource/barlow/latin-600.css";
import "@fontsource/barlow/latin-700.css";
import "./ui/theme.css";
import "./shell/shell.css";
import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./core/api";
import { hasLocalSession } from "./core/session";
import type { StudyModule } from "./core/module";
import { usePath } from "./core/router";
import { loadSubjects } from "./core/subjects";
import { loadTheme } from "./core/theme";
import { Backups } from "./shell/Backups";
import { Boundary } from "./shell/Boundary";
import { Home } from "./shell/Home";
import { loadModules } from "./shell/modules";
import { Sidebar } from "./shell/Sidebar";
import { StylePage } from "./shell/StylePage";
import { Notice } from "./ui";

function App() {
  const path = usePath();
  const [modules, setModules] = useState<StudyModule[] | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const page = path[0] ?? "";

  const check = useCallback(async () => {
    try {
      const [backups, health] = await Promise.all([
        api.get<{ error: string | null }>("/backups"), api.get<{ broken: Record<string, string> }>("/health")]);
      setProblems([
        ...(backups.error ? [backups.error] : []),
        ...Object.entries(health.broken).map(([id, why]) => `The module “${id}” does not start (${why}).`)]);
    } catch (e) {
      setProblems([(e as Error).message]);
    }
    await Promise.allSettled([loadSubjects(), loadTheme()]);
  }, []);
  useEffect(() => {
    void check();
    void loadModules().then((r) => {
      setModules(r.modules);
      if (r.broken.length) setProblems((p) => [...p, `Screen unavailable: ${r.broken.join(", ")}.`]);
    });
    const timer = setInterval(check, 10 * 60_000);
    return () => clearInterval(timer);
  }, [check]);
  useEffect(() => setOpen(false), [path.join("/")]);

  if (!modules) return null;
  const module = modules.find((m) => m.id === page);
  return (
    <div className="app">
      <div className="burger"><strong>Joker Study app</strong><button className="plus" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(!open)}>≡</button></div>
      <Sidebar modules={modules} path={path} open={open} />
      <main className={`main ${module ? "" : "stars"}`}>
        {problems.length > 0 && page !== "backups" && (
          <div className="topnotice"><Notice kind="error" action={<a href="#/backups">View</a>}>{problems.join(" ")}</Notice></div>
        )}
        <Boundary key={page}>
          {module ? <module.Main path={path.slice(1)} /> : page === "backups" ? <Backups onChange={check} /> : page === "style" ? <StylePage /> : <Home modules={modules} />}
        </Boundary>
      </main>
      <Wipe page={page} />
    </div>
  );
}

/** Colour sweep when the page changes. Removed by a timer: it cannot stay on screen. */
function Wipe({ page }: { page: string }) {
  const last = useRef(page);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (last.current === page) return;
    last.current = page;
    if (document.hidden) return;
    setTurn((n) => n + 1);
    const timer = setTimeout(() => setTurn(0), 650);
    return () => clearTimeout(timer);
  }, [page]);
  return turn > 0 && <div className="wipe" key={turn} aria-hidden><i /><i /><i /></div>;
}

createRoot(document.getElementById("root")!).render(<StrictMode>{hasLocalSession() ? <App /> : <p>Start Joker Study from its launcher to open your data.</p>}</StrictMode>);
