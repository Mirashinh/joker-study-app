/** What a key asks for during review. Same shortcuts as Anki. */
export type ReviewAction =
  | { do: "reveal" } | { do: "undo" } | { do: "edit" } | { do: "mark" }
  | { do: "rate"; rating: number }
  | { do: "flag"; flag: number }
  | { do: "bulk"; action: "bury" | "bury_note" | "suspend" | "suspend_note" };

export type Key = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey">;

const BULK = { "-": "bury", "=": "bury_note", "@": "suspend", "!": "suspend_note" } as const;

export function reviewAction(e: Key, revealed: boolean): ReviewAction | null {
  const digit = Number(/^(?:Digit|Numpad)([1-7])$/.exec(e.code)?.[1] ?? 0);
  if (e.ctrlKey && !e.metaKey && !e.altKey && digit) return { do: "flag", flag: digit };
  if (e.key.toLowerCase() === "z" && !e.altKey) return { do: "undo" };
  // signs come before digits: "!" is also shift+1 on a QWERTY keyboard
  if (e.key in BULK && !e.ctrlKey && !e.metaKey) return { do: "bulk", action: BULK[e.key as keyof typeof BULK] };
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === " " || e.key === "Enter") return revealed ? { do: "rate", rating: 3 } : { do: "reveal" };
  if (digit && digit <= 4) return revealed ? { do: "rate", rating: digit } : null;
  if (e.key === "*") return { do: "mark" };
  if (e.key.toLowerCase() === "e") return { do: "edit" };
  return null;
}
