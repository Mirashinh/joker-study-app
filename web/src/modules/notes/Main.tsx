import { useCallback, useEffect, useState } from "react";
import { navigate } from "../../core/router";
import { Home } from "./Home";
import { ImportPage } from "./ImportPage";
import { PageView } from "./PageView";
import { SearchDialog } from "./Search";
import { Trash } from "./Trash";
import { pageHref } from "./types";

export default function Main({ path }: { path: string[] }) {
  const [searching, setSearching] = useState(false);
  const search = useCallback(() => setSearching(true), []);
  const asked = path[0] === "search";
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k" && !e.defaultPrevented) {
        e.preventDefault();
        setSearching((s) => !s);
      }
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, []);
  const id = Number(path[0]);
  return (
    <div className="notes">
      {asked || !path[0] ? <Home onSearch={search} />
        : path[0] === "trash" ? <Trash />
        : path[0] === "import" ? <ImportPage />
        : id > 0 ? <PageView key={id} id={id} target={path[1] === "bloc" ? path[2] : undefined} onOpen={(p) => navigate(pageHref(p))} onSearch={search} />
        : <div className="notes-paper"><p>This address does not exist. <a href="#/notes">Back to notes</a></p></div>}
      <SearchDialog open={searching || asked} onClose={() => {
        setSearching(false);
        if (asked) navigate("/notes");
      }} />
    </div>
  );
}
