import { Field } from "../../ui";

export const Chip = ({ name, color }: { name: string; color: string }) =>
  <span className="focus-chip"><i style={{ background: color }} />{name}</span>;

export const MinutesField = ({ value, max, onChange }: { value: string; max: number; onChange: (v: string) => void }) => (
  <div className="focus-minutes">
    <Field label="Counted minutes">
      <input className="input" type="number" inputMode="numeric" required min={0} max={max} value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
    <p className="muted">Correct this if you forgot to stop. {max} min at most.</p>
  </div>
);
