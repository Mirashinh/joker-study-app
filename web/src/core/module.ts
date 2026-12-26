import type { ComponentType } from "react";

/** Contract of a module. `src/modules/<id>/index.tsx` exports it by default. */
export interface StudyModule {
  /** Same as the folder, the first part of the address (#/<id>/...) and the API (/api/<id>/...). */
  id: string;
  title: string;
  /** Position in the sidebar. */
  order: number;
  icon: ComponentType;
  /** Main area. `path` is the address after the id: #/notes/12/edit gives ["12", "edit"]. */
  Main: ComponentType<{ path: string[] }>;
  /** Content shown in the sidebar, under the module, when it is active. */
  Sidebar?: ComponentType<{ path: string[] }>;
  /** Entries of the "New" button. */
  newActions?: { label: string; run: () => void | Promise<void> }[];
  /** Last opened items, merged into "Recent". `at` is an ISO date. */
  recents?: () => Promise<Recent[]>;
}

export interface Recent {
  title: string;
  /** Full address, e.g. "/notes/12". */
  href: string;
  at: string;
}
