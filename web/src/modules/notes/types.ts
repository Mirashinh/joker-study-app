/** Block as saved (editor JSON). */
export interface StoredBlock {
  id?: string;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: StoredBlock[];
}

export interface PageRef {
  id: number;
  title: string;
  icon: string | null;
  kind: "page" | "database";
}

/** `parent_id` is -1 for a favourite stored in a database: it has no place in the tree. */
export interface TreePage extends PageRef {
  parent_id: number | null;
  favourite: boolean;
}

export interface Page extends PageRef {
  parent_id: number | null;
  cover: string | null;
  favourite: boolean;
  full_width: boolean;
  small_text: boolean;
  subject_id: number | null;
  content: StoredBlock[];
  rev: number;
  props: Record<string, unknown>;
  serial: number | null;
  is_template: boolean;
  trashed: boolean;
  created_at: string;
  updated_at: string;
  path: PageRef[];
  children: PageRef[];
  backlinks: PageRef[];
}

export interface Hit extends PageRef {
  parent: string | null;
  snippet: string;
}

export const UNTITLED = "Untitled";
export const titleOf = (p: { title: string }) => p.title.trim() || UNTITLED;
export const pageHref = (id: number) => `/notes/${id}`;
