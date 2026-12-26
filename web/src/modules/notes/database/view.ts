import type { Database, Property, Row, View, ViewConfig } from "./model";
import type { Actions } from "./useDatabase";

export interface ViewProps {
  db: Database;
  view: View;
  /** Filtered and sorted rows. */
  rows: Row[];
  shown: Property[];
  actions: Actions;
  readOnly: boolean;
  inline: boolean;
  save: (config: Partial<ViewConfig>) => void;
  open: (id: number) => void;
  add: (values?: Record<string, unknown>) => Promise<number | null>;
}
