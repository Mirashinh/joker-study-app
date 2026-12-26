import { useEffect, useMemo, useState } from "react";
import type { FrimousseEmojiData } from "@blocknote/core/emoji-data";
import { uploadFile } from "./store";
import { type Anchor, fold, Popup } from "./popup";

const SHOWN = 180;

/** Icon picker: emoji or small image. */
export function EmojiPicker({ anchor, onPick, onClose, images }:
  { anchor: Anchor; onPick: (icon: string | null) => void; onClose: () => void; images?: boolean }) {
  const [data, setData] = useState<FrimousseEmojiData | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void import("@blocknote/core/emoji-data").then((m) => m.loadFrimousseData("en")).then(setData, () => setError("Emojis could not be loaded."));
  }, []);
  const found = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    const named = (label: string) => words.every((w) => fold(label).includes(w));
    // Those whose name contains the words come before those found by a tag.
    return (data?.emojis ?? []).filter((e) => named(`${e.label} ${e.tags.join(" ")}`)).sort((a, b) => Number(named(b.label)) - Number(named(a.label)));
  }, [data, query]);
  const [limit, setLimit] = useState(SHOWN);
  const pick = (icon: string | null) => {
    onClose();
    onPick(icon);
  };
  return (
    <Popup anchor={anchor} onClose={onClose} label="Choose an icon" width={344}>
      <input className="notes-search" autoFocus placeholder="Search emojis" aria-label="Search emojis" value={query}
        onChange={(e) => (setQuery(e.target.value), setLimit(SHOWN))}
        onKeyDown={(e) => e.key === "Enter" && found[0] && pick(found[0].emoji)} />
      <div className="notes-emojis" onScroll={(e) => {
        const el = e.currentTarget;
        if (el.scrollTop + el.clientHeight > el.scrollHeight - 200) setLimit((n) => (n < found.length ? n + SHOWN : n));
      }}>
        {found.slice(0, limit).map((e) => <button type="button" key={e.emoji} title={e.label} aria-label={e.label} onClick={() => pick(e.emoji)}>{e.emoji}</button>)}
        {data && !found.length && <p className="notes-none">No emoji</p>}
      </div>
      {error && <p className="notes-none" role="alert">{error}</p>}
      <div className="notes-popup-foot">
        <button type="button" onClick={() => pick(null)}>Remove</button>
        {images && (
          <label className="notes-file">Image<input type="file" accept="image/*" onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              pick((await uploadFile(file)).url);
            } catch (err) {
              setError((err as Error).message);
            }
          }} /></label>
        )}
      </div>
    </Popup>
  );
}

export function PageIcon({ icon, kind = "page" }: { icon: string | null; kind?: "page" | "database" }) {
  if (icon?.startsWith("/")) return <img className="notes-icon" src={icon} alt="" />;
  if (icon) return <span className="notes-icon" aria-hidden>{icon}</span>;
  return (
    <svg className="notes-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      {kind === "database" ? <path d="M3 5h18v14H3zM3 10h18M9 10v9" /> : <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" />}
    </svg>
  );
}
