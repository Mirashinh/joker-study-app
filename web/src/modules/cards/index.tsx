import { useEffect } from "react";
import { api } from "../../core/api";
import type { StudyModule } from "../../core/module";
import { Browse } from "./Browse";
import "./cards.css";
import { go, leaf, refreshInbox, to, useInbox } from "./data";
import { Decks } from "./Decks";
import { EditNote, NewNote } from "./Editor";
import { Import } from "./Import";
import { Inbox } from "./Inbox";
import { Review } from "./Review";
import { Stats } from "./Stats";

const Icon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden>
    <path d="M9 3.5 20.5 6 17.6 19.4 6.2 17Z" /><path d="M6.6 6.5 3.5 7.6 7.4 20.5l4.2-1.3" /><path d="m13.8 8.2 1 2.4 2.5.5-2 1.7.3 2.6-2.2-1.4-2.4 1 .7-2.5-1.6-2 2.6-.1Z" fill="currentColor" stroke="none" />
  </svg>
);

function Main({ path }: { path: string[] }) {
  const [page, arg] = path;
  const id = Number(arg);
  switch (page) {
    case undefined: return <Decks />;
    case "new-deck": return <Decks create />;
    case "new-filtered": return <Decks filter />;
    case "review": return <Review key={id} deckId={id} />;
    case "new": return <NewNote key={arg} deckId={id || null} />;
    case "note": return <EditNote id={id} />;
    case "browse": return <Browse query={arg ?? ""} />;
    case "inbox": return <Inbox />;
    case "stats": return <Stats deckId={id || null} />;
    case "import": return <Import />;
    default: return <div className="cards-page"><p>This page does not exist. <a href={to()}>View decks</a></p></div>;
  }
}

function Sidebar({ path }: { path: string[] }) {
  const waiting = useInbox();
  useEffect(() => { void refreshInbox().catch(() => {}); }, []);
  const page = path[0] ?? "";
  const links = [["", "Decks"], ["browse", "Browse"], ["inbox", "Inbox"], ["stats", "Statistics"], ["import", "Import"]] as const;
  return (
    <ul className="cards-nav">
      {links.map(([id, label]) => (
        <li key={id}><a href={id ? to(id) : to()} aria-current={page === id ? "page" : undefined}>{label}{id === "inbox" && waiting > 0 && <b><span className="sr">, </span>{waiting}</b>}</a></li>
      ))}
    </ul>
  );
}

const cards: StudyModule = {
  id: "cards", title: "Cards", order: 2, icon: Icon, Main, Sidebar,
  newActions: [{ label: "Card", run: () => go("new") }, { label: "Deck", run: () => go("new-deck") }],
  recents: async () => (await api.get<{ id: number; name: string; at: string }[]>("/cards/recents"))
    .map((d) => ({ title: leaf(d.name), href: `/cards/review/${d.id}`, at: d.at })),
};
export default cards;
