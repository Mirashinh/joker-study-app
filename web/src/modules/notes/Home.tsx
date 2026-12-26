import { useData } from "../../core/useData";
import { Button, Notice, RansomTitle } from "../../ui";
import { showMoment } from "./database/dates";
import { PageIcon } from "./EmojiPicker";
import { newPage } from "./store";
import { pageHref, type PageRef, titleOf } from "./types";

export function Home({ onSearch }: { onSearch: () => void }) {
  const { data, error } = useData<(PageRef & { updated_at: string })[]>("/notes/recent?limit=12");
  return (
    <div className="notes-home">
      <header className="notes-banner">
        <RansomTitle text="Notes" size="clamp(2.6rem, 6vw, 4.2rem)" />
        <div className="actions">
          <Button onClick={() => newPage()}>New page</Button>
          <Button look="quiet" onClick={() => newPage("database")}>New database</Button>
          <Button look="dark" onClick={onSearch}>Search ⌘K</Button>
        </div>
      </header>
      {error && <Notice kind="error">{error}</Notice>}
      {data?.length === 0 && <p className="notes-empty">Nothing here yet. Create a page, or <a href="#/notes/import">import your Markdown notes</a>.</p>}
      <ul className="notes-tiles">
        {data?.map((p) => (
          <li key={p.id}><a href={`#${pageHref(p.id)}`}><PageIcon icon={p.icon} kind={p.kind} /><b>{titleOf(p)}</b><small>{showMoment(p.updated_at)}</small></a></li>
        ))}
      </ul>
    </div>
  );
}
