import { useState } from "react";
import { type Anchor, anchorOf } from "../popup";
import { announce } from "../store";
import type { Page } from "../types";
import { AUTOMATIC, type Option, type Property, type Row, TYPE_NAMES } from "./model";
import { valueOf } from "./query";
import { useDatabase } from "./useDatabase";
import { Value, ValueEditor } from "./values";

/** Properties of a database item, above its text. */
export function RowProperties({ page, databaseId, readOnly, onChange }: { page: Page; databaseId: number; readOnly: boolean; onChange: (props: Record<string, unknown>) => void }) {
  const { db, error, actions } = useDatabase(databaseId);
  const [edit, setEdit] = useState<{ property: Property; anchor: Anchor } | null>(null);
  if (error) return <p className="notes-error" role="alert">{error}</p>;
  if (!db) return null;
  const row = db.rows.find((r) => r.id === page.id) ?? ({ ...page, serial: page.serial ?? 0 } as Row);
  const save = async (p: Property, value: unknown) => {
    const props = { ...page.props, [p.id]: value };
    if (value === null) delete props[p.id];
    onChange(props);
    await actions.setValues(page.id, { [p.id]: value });
    announce({ kind: "database", id: databaseId }, true);
  };
  const option = async (p: Property, o: Option, value: unknown) => {
    await actions.changeProperty(p, { config: { ...p.config, options: [...(p.config.options ?? []), o] } });
    await save(p, value);
  };
  const open = (p: Property, el: Element) => (p.type === "checkbox" ? void save(p, valueOf(row, p) === true ? null : true) : setEdit({ property: p, anchor: anchorOf(el) }));
  const shown = db.properties.filter((p) => !(page.is_template && AUTOMATIC.includes(p.type)));
  if (!shown.length) return null;
  return (
    <dl className="notes-props">
      {shown.map((p) => (
        <div key={p.id}>
          <dt title={TYPE_NAMES[p.type]}>{p.name}</dt>
          <dd>
            {readOnly || AUTOMATIC.includes(p.type) ? <span className="notes-propvalue"><Value row={row} property={p} /></span> : (
              <div role="button" tabIndex={0} className="notes-propvalue" aria-label={`Edit ${p.name}`} onClick={(e) => open(p, e.currentTarget)}
                onKeyDown={(e) => e.target === e.currentTarget && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), open(p, e.currentTarget))}>
                <Value row={row} property={p} />{p.type !== "checkbox" && valueOf(row, p) === undefined && <span className="notes-void">Empty</span>}
              </div>
            )}
          </dd>
        </div>
      ))}
      {edit && <ValueEditor property={db.properties.find((p) => p.id === edit.property.id) ?? edit.property} anchor={edit.anchor} value={valueOf(row, edit.property)}
        onSave={(v) => void save(edit.property, v)} onOption={(o, v) => void option(db.properties.find((p) => p.id === edit.property.id)!, o, v)} onClose={() => setEdit(null)} />}
    </dl>
  );
}
