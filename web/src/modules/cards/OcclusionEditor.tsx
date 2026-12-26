import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import { Button } from "../../ui";
import { ErrorLine } from "./parts";
import { mediaUrl, uploadImage } from "./data";
import { fit, type Mask, MIN } from "./occlusion";

type Drag = { mode: "draw" | "move" | "size"; index: number; x: number; y: number; from: Mask };

/** Masks on an image, by mouse or keyboard. One card per mask. */
export function OcclusionEditor({ image, masks, hideAll, onImage, onChange }: {
  image: string | null; masks: Mask[]; hideAll: boolean;
  onImage?: (name: string) => void; onChange: (masks: Mask[], hideAll: boolean) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [shape, setShape] = useState<"rect" | "ellipse">("rect");
  const [error, setError] = useState<string | null>(null);

  const load = async (file?: File) => {
    if (!file) return;
    setError(null);
    try {
      onImage!(await uploadImage(file));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (!image) return (
    <div className="cards-drop" tabIndex={0} aria-label="Image occlusion" onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); void load(e.dataTransfer.files[0]); }} onPaste={(e) => void load(e.clipboardData.files[0])}>
      <p>Drop or paste an image here</p>
      <label className="btn main">Choose an image<input type="file" accept="image/*" onChange={(e) => void load(e.target.files?.[0])} /></label>
      <ErrorLine text={error} />
    </div>
  );

  const next = () => Math.max(0, ...masks.map((m) => m.ordinal)) + 1;
  const set = (index: number, m: Mask) => onChange(masks.map((x, i) => (i === index ? fit(m) : x)), hideAll);
  const remove = (index: number) => { onChange(masks.filter((_, i) => i !== index), hideAll); setPicked(null); };
  const at = (e: PointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const start = (e: PointerEvent, mode: Drag["mode"], index: number) => {
    if (e.button) return;
    e.preventDefault();
    e.stopPropagation();
    area.current!.setPointerCapture(e.pointerId);
    const p = at(e);
    const from = masks[index] ?? { ordinal: next(), shape, left: p.x, top: p.y, width: 0, height: 0 };
    drag.current = { mode, index, ...p, from };
    setPicked(index < masks.length ? index : null);
    if (index < masks.length) (e.currentTarget.closest(".cards-mask") as HTMLElement | null)?.focus();
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = at(e), dx = p.x - d.x, dy = p.y - d.y;
    if (d.mode === "draw") {
      const clamp = (n: number) => Math.min(1, Math.max(0, n));
      const x = clamp(p.x), y = clamp(p.y);
      const drawn = { ...d.from, left: Math.min(d.x, x), top: Math.min(d.y, y), width: Math.abs(x - d.x), height: Math.abs(y - d.y) };
      if (drawn.width < MIN && drawn.height < MIN && !masks[d.index]) return; // a simple click creates nothing
      onChange([...masks.slice(0, d.index), fit(drawn)], hideAll);
      setPicked(d.index);
    } else if (d.mode === "move") set(d.index, { ...d.from, left: d.from.left + dx, top: d.from.top + dy });
    else set(d.index, { ...d.from, width: Math.min(1 - d.from.left, d.from.width + dx), height: Math.min(1 - d.from.top, d.from.height + dy) });
  };
  const key = (e: KeyboardEvent, i: number) => {
    const m = masks[i]!, step = 0.01;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(i); }
    else if (by && !m.raw) {
      e.preventDefault();
      set(i, e.shiftKey ? { ...m, width: m.width + by[0]!, height: m.height + by[1]! } : { ...m, left: m.left + by[0]!, top: m.top + by[1]! });
    }
  };

  return (
    <div className="cards-occlusion">
      <div className="cards-tools">
        <div role="group" aria-label="Shape">
          {(["rect", "ellipse"] as const).map((s) => <button type="button" key={s} aria-pressed={shape === s} onClick={() => setShape(s)}>{s === "rect" ? "▭ Rectangle" : "◯ Ellipse"}</button>)}
        </div>
        <Button small look="quiet" onClick={() => { onChange([...masks, { ordinal: next(), shape, left: .4, top: .4, width: .2, height: .12 }], hideAll); setPicked(masks.length); }}>+ Mask</Button>
        <Button small look="quiet" disabled={picked === null} onClick={() => remove(picked!)}>Remove</Button>
      </div>
      <p className="muted">Draw a mask on each area to guess. Keyboard: arrows to move, shift+arrows to resize, delete to remove.</p>
      <div className="cards-stage">
        <div ref={area} className="cards-image" onPointerDown={(e) => start(e, "draw", masks.length)} onPointerMove={move}
          onPointerUp={() => {
            const d = drag.current;
            drag.current = null;
            if (d) area.current!.querySelectorAll<HTMLElement>(".cards-mask")[d.index]?.focus(); // the keyboard takes over
          }} onPointerCancel={() => (drag.current = null)}>
          <img src={mediaUrl(image)} alt="Image to mask" draggable={false} />
          {masks.map((m, i) => (
            <div key={i} tabIndex={0} role="button" aria-label={`Mask ${m.ordinal}`} aria-pressed={picked === i} className={`cards-mask ${m.shape}`}
              style={{ left: `${m.left * 100}%`, top: `${m.top * 100}%`, width: `${m.width * 100}%`, height: `${m.height * 100}%` }}
              onFocus={() => setPicked(i)} onKeyDown={(e) => key(e, i)} onPointerDown={(e) => (m.raw ? e.stopPropagation() : start(e, "move", i))}>
              <span>{m.ordinal}</span>
              {picked === i && !m.raw && <i onPointerDown={(e) => start(e, "size", i)} />}
            </div>
          ))}
        </div>
      </div>
      <fieldset className="cards-modes">
        <legend>During the question</legend>
        <label className="cards-check"><input type="radio" name="mode" checked={hideAll} onChange={() => onChange(masks, true)} /> Hide all, guess one</label>
        <label className="cards-check"><input type="radio" name="mode" checked={!hideAll} onChange={() => onChange(masks, false)} /> Hide only the mask to guess</label>
      </fieldset>
    </div>
  );
}
