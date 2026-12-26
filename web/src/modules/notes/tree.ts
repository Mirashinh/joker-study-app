import type { TreePage } from "./types";

export interface TreeRow {
  page: TreePage;
  depth: number;
  open: boolean;
  parent: boolean;
}

/** Visible rows of the tree, in display order. `hidden` hides the children of the dragged page. */
export function visibleRows(pages: TreePage[], open: ReadonlySet<number>, hidden?: number): TreeRow[] {
  const children = new Map<number | null, TreePage[]>();
  for (const p of pages) children.set(p.parent_id, [...(children.get(p.parent_id) ?? []), p]);
  const out: TreeRow[] = [];
  const stack = (children.get(null) ?? []).map((page) => ({ page, depth: 0 })).reverse();
  while (stack.length) {
    const { page, depth } = stack.pop()!;
    const inside = children.get(page.id) ?? [];
    const shown = inside.length > 0 && open.has(page.id) && page.id !== hidden;
    out.push({ page, depth, open: shown, parent: inside.length > 0 });
    if (shown) stack.push(...inside.map((p) => ({ page: p, depth: depth + 1 })).reverse());
  }
  return out;
}

/** Pages above `id`, from the closest to the root. */
export function ancestors(pages: TreePage[], id: number): number[] {
  const parents = new Map(pages.map((p) => [p.id, p.parent_id]));
  const out: number[] = [];
  for (let at = parents.get(id); at != null && at !== -1 && !out.includes(at); at = parents.get(at)) out.push(at);
  return out;
}

export interface Drop {
  parent_id: number | null;
  after_id: number | null;
  first: boolean;
  depth: number;
}

/**
 * Target when row `active` is dropped on row `over`, shifted by `shift` levels to the right.
 * Children of the dragged page are hidden (`visibleRows(..., active)`): it cannot enter itself.
 */
export function dropPlace(rows: TreeRow[], active: number, over: number, shift: number): Drop | null {
  const from = rows.findIndex((r) => r.page.id === active);
  const to = rows.findIndex((r) => r.page.id === over);
  if (from < 0 || to < 0) return null;
  const list = rows.filter((_, i) => i !== from);
  list.splice(to, 0, rows[from]!);
  const above = list[to - 1];
  const below = list[to + 1];
  const deepest = above ? above.depth + (above.page.kind === "database" ? 0 : 1) : 0;
  const depth = Math.min(Math.max(rows[from]!.depth + shift, below?.depth ?? 0), deepest);
  if (!above) return { parent_id: null, after_id: null, first: true, depth: 0 };
  if (depth > above.depth) return { parent_id: above.page.id, after_id: null, first: true, depth };
  // Go up to the sibling right above, at the same level.
  for (let i = to - 1; i >= 0; i--) {
    const r = list[i]!;
    if (r.depth === depth) return { parent_id: r.page.parent_id, after_id: r.page.id, first: false, depth };
  }
  return null;
}
