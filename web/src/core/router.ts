import { useSyncExternalStore } from "react";

const read = () => location.hash.slice(1) || "/";
const subscribe = (fn: () => void) => {
  addEventListener("hashchange", fn);
  return () => removeEventListener("hashchange", fn);
};

export const navigate = (href: string) => {
  location.hash = href;
};

/** Current address, split: #/notes/12 gives ["notes", "12"]. */
export function usePath(): string[] {
  return useSyncExternalStore(subscribe, read).split("/").filter(Boolean).map(decodeURIComponent);
}
