/** Library addresses: #/library, #/library/folder/3, #/library/doc/12/p/34/s/100-400. */
export type Place =
  | { kind: "folder"; id: number | null }
  | { kind: "doc"; id: number; page?: number; range?: [number, number] };

const whole = (s: string | undefined) => (s && /^\d+$/.test(s) ? Number(s) : undefined);

export function parse(path: string[]): Place {
  const id = whole(path[1]);
  if (path[0] === "folder" && id !== undefined) return { kind: "folder", id };
  if (path[0] !== "doc" || id === undefined) return { kind: "folder", id: null };
  const page = path[2] === "p" ? whole(path[3]) : undefined;
  if (page === undefined) return { kind: "doc", id };
  const [a, b] = path[4] === "s" ? (path[5] ?? "").split("-").map(whole) : [];
  return a !== undefined && b !== undefined && a < b ? { kind: "doc", id, page, range: [a, b] } : { kind: "doc", id, page };
}

export const folderHref = (id: number | null) => (id === null ? "/library" : `/library/folder/${id}`);
export const docHref = (id: number, page?: number, range?: [number, number]) =>
  `/library/doc/${id}${page ? `/p/${page}` : ""}${page && range ? `/s/${range[0]}-${range[1]}` : ""}`;
