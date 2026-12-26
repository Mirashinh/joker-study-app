import type { StudyModule } from "../core/module";
import { RansomTitle, Scene } from "../ui";
import "./style.css";

const LINES: Record<string, string> = {
  focus: "Start a session and track your time.",
  cards: "Review what is due today.",
  library: "Read your PDFs and ask them questions.",
  notes: "Write, link and organise your courses.",
};

export function Home({ modules }: { modules: StudyModule[] }) {
  return (
    <Scene image="home" mood="pause" focus="50% 20%" className="hero home">
      <RansomTitle text="Joker Study app" size="clamp(2.2rem, 5.2vw, 4.4rem)" />
      <ul className="menu on-ink">
        {modules.map((m) => (
          <li key={m.id}><a href={`#/${m.id}`}><m.icon /><b>{m.title}</b><span>{LINES[m.id]}</span></a></li>
        ))}
      </ul>
    </Scene>
  );
}
