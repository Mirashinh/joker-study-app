import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type ApiError } from "../../../core/api";
import { announce, duplicatePage, showName, trashPage, useNews } from "../store";
import type { Database, Property, PropertyType, View, ViewConfig, ViewType } from "./model";

export interface Actions {
  setValues: (row: number, values: Record<string, unknown>) => Promise<void>;
  rename: (row: number, title: string) => Promise<void>;
  addRow: (values?: Record<string, unknown>, more?: { title?: string; template?: number }) => Promise<number | null>;
  /** Place the row right before `before`, or at the end. */
  placeRow: (row: number, before: number | null) => Promise<void>;
  duplicateRow: (row: number) => Promise<void>;
  trashRow: (row: number) => Promise<void>;
  addTemplate: () => Promise<number | null>;
  saveView: (view: View, change: { name?: string; type?: ViewType; config?: Partial<ViewConfig> }) => Promise<void>;
  addView: (name: string, type: ViewType, config?: ViewConfig) => Promise<string | null>;
  deleteView: (view: View) => Promise<void>;
  properties: () => Property[];
  addProperty: (name: string, type: PropertyType) => Promise<string | null>;
  changeProperty: (p: Property, change: Partial<Pick<Property, "name" | "type" | "config">> & { force?: boolean }) => Promise<void>;
  deleteProperty: (p: Property) => Promise<void>;
  orderProperties: (ids: string[]) => Promise<void>;
}

/** Content of a database. Each change shows at once; if the server refuses it, the database reloads. */
export function useDatabase(id: number) {
  const [db, setState] = useState<Database | null>(null);
  /** Last known value, readable without waiting for the render. */
  const latest = useRef<Database | null>(null);
  const setDb = useCallback((next: Database) => setState((latest.current = next)), []);
  const [error, setError] = useState<string | null>(null);
  /** Conversion that would erase values: waits for the user's approval. */
  const [question, setQuestion] = useState<{ text: string; yes: () => void } | null>(null);
  const turn = useRef(0);
  const path = `/notes/databases/${id}`;

  const reload = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const next = await api.get<Database>(path);
      if (mine === turn.current) setDb(next);
      return next;
    } catch (e) {
      if (mine === turn.current) setError((e as Error).message);
      return null;
    }
  }, [path, setDb]);
  useEffect(() => void reload(), [reload]);

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const rows = db?.rows;
  const linked = db?.properties.some((p) => p.type === "relation" || p.type === "rollup");
  useNews(useCallback((n) => {
    if (linked || (n.kind === "database" && n.id === id) || (n.kind === "page" && rows?.some((r) => r.id === n.id))) {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void reload(), 300);
    }
  }, [id, linked, rows, reload]));

  const actions = useMemo<Actions>(() => {
    /** Apply `now` on screen, send, and reload the database if sending fails. */
    const run = async <T,>(send: () => Promise<T>, now?: (d: Database) => Database, again = false): Promise<T | null> => {
      setError(null);
      turn.current++;
      if (now && latest.current) setDb(now(latest.current));
      try {
        const out = await send();
        if (again) await reload();
        announce({ kind: "database", id }, true);
        return out;
      } catch (e) {
        await reload();
        setError((e as Error).message);
        return null;
      }
    };
    const rowsOf = (d: Database, row: number, change: (r: Database["rows"][number]) => Database["rows"][number]) =>
      ({ ...d, rows: d.rows.map((r) => (r.id === row ? change(r) : r)) });
    const self: Actions = {
      properties: () => latest.current?.properties ?? [],
      setValues: async (row, values) => void await run(() => api.patch(`/notes/pages/${row}/props`, { values }),
        (d) => rowsOf(d, row, (r) => ({ ...r, props: Object.fromEntries(Object.entries({ ...r.props, ...values }).filter(([, v]) => v !== null)), updated_at: new Date().toISOString() }))),
      rename: async (row, title) => {
        showName(row, { title });
        await run(() => api.patch(`/notes/pages/${row}`, { title }), (d) => rowsOf(d, row, (r) => ({ ...r, title })));
      },
      addRow: async (values = {}, { title = "", template } = {}) =>
        (await run(() => api.post<{ id: number }>(`${path}/rows`, { title, props: values, template_id: template ?? null }), undefined, true))?.id ?? null,
      placeRow: async (row, before) => {
        const rows = latest.current?.rows ?? [];
        const moved = rows.find((r) => r.id === row);
        if (!moved || row === before) return;
        const rest = rows.filter((r) => r.id !== row);
        const found = rest.findIndex((r) => r.id === before);
        const at = found < 0 ? rest.length : found;
        const after = rest[at - 1]?.id ?? null;
        await run(() => api.post(`/notes/pages/${row}/move`, { parent_id: id, after_id: after, first: after === null }),
          (d) => ({ ...d, rows: [...rest.slice(0, at), moved, ...rest.slice(at)] }));
      },
      duplicateRow: async (row) => void await run(() => duplicatePage(row), undefined, true),
      trashRow: async (row) => void await run(() => trashPage(row), (d) => ({ ...d, rows: d.rows.filter((r) => r.id !== row), templates: d.templates.filter((t) => t.id !== row) })),
      addTemplate: async () => (await run(() => api.post<{ id: number }>(`${path}/rows`, { title: "New template", is_template: true }), undefined, true))?.id ?? null,
      saveView: async (view, { config, ...rest }) => {
        const next = { ...view, ...rest, config: { ...view.config, ...config } };
        await run(() => api.patch(`/notes/views/${view.id}`, { ...rest, config: next.config }), (d) => ({ ...d, views: d.views.map((v) => (v.id === view.id ? next : v)) }));
      },
      addView: async (name, type, config = {}) => (await run(() => api.post<{ id: string }>(`${path}/views`, { name, type, config }), undefined, true))?.id ?? null,
      deleteView: async (view) => void await run(() => api.delete(`/notes/views/${view.id}`), undefined, true),
      addProperty: async (name, type) => (await run(() => api.post<{ id: string }>(`${path}/properties`, { name, type }), undefined, true))?.id ?? null,
      changeProperty: async (p, change) => {
        try {
          setError(null);
          await api.patch(`/notes/properties/${p.id}`, change);
          announce({ kind: "database", id }, true);
        } catch (e) {
          if ((e as ApiError).status === 409 && !change.force) setQuestion({ text: (e as Error).message, yes: () => void self.changeProperty(p, { ...change, force: true }) });
          else setError((e as Error).message);
        }
        await reload();
      },
      deleteProperty: async (p) => void await run(() => api.delete(`/notes/properties/${p.id}`), undefined, true),
      orderProperties: async (ids) => void await run(() => api.put(`${path}/properties/order`, { ids }),
        (d) => ({ ...d, properties: ids.flatMap((i) => d.properties.find((p) => p.id === i) ?? []) })),
    };
    return self;
  }, [id, path, reload, setDb]);

  return { db, error, setError, reload, actions, question, setQuestion };
}
