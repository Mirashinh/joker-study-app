/** Masks of an image, in Anki's native format: {{c1::image-occlusion:rect:left=.1:top=.2:width=.3:height=.4:oi=1}} */
export interface Mask {
  ordinal: number;
  shape: "rect" | "ellipse" | "other";
  /** Box, as a fraction of the image. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** Anki properties this editor keeps untouched (angle, colour). */
  extra?: string;
  /** Shape that cannot be edited here (polygon, text): written back as is. */
  raw?: string;
}

const NEEDLE = /\{\{c(\d+)::image-occlusion:([a-z]+):([\s\S]*?)\}\}/g;
export const MIN = 0.01;

const show = (n: number) => String(Number(n.toFixed(4))).replace(/^0(?=\.)/, "");
const round = (n: number) => Number(n.toFixed(4));

export function parse(field: string): { masks: Mask[]; hideAll: boolean } {
  let hideAll = false;
  const masks = [...field.matchAll(NEEDLE)].map(([, ordinal, shape, body]): Mask => {
    const props = body!.split(":").filter(Boolean);
    if (props.includes("oi=1")) hideAll = true;
    const kept = props.filter((p) => !p.startsWith("oi="));
    const all = Object.fromEntries(kept.map((p) => [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)]));
    const n = (key: string) => Number(all[key] ?? 0);
    const box = shape === "ellipse"
      ? { left: n("left"), top: n("top"), width: round(n("rx") * 2), height: round(n("ry") * 2) }
      : { left: n("left"), top: n("top"), width: n("width"), height: n("height") };
    if (shape !== "rect" && shape !== "ellipse") return { ordinal: Number(ordinal), shape: "other", ...box, raw: `${shape}:${kept.join(":")}` };
    const extra = kept.filter((p) => !/^(left|top|width|height|rx|ry)=/.test(p)).join(":");
    return { ordinal: Number(ordinal), shape, ...box, ...(extra && { extra }) };
  });
  return { masks, hideAll };
}

export function serialize(masks: Mask[], hideAll: boolean): string {
  return masks.map((m) => {
    const size = m.shape === "ellipse"
      ? `rx=${show(m.width / 2)}:ry=${show(m.height / 2)}` : `width=${show(m.width)}:height=${show(m.height)}`;
    const body = m.raw ?? `${m.shape}:left=${show(m.left)}:top=${show(m.top)}:${size}${m.extra ? `:${m.extra}` : ""}`;
    return `{{c${m.ordinal}::image-occlusion:${body}${hideAll ? ":oi=1" : ""}}}<br>`;
  }).join("");
}

/** Bring a mask back inside the image. */
export function fit<T extends Mask>(m: T): T {
  const width = Math.min(1, Math.max(MIN, m.width)), height = Math.min(1, Math.max(MIN, m.height));
  return { ...m, width, height, left: round(Math.min(1 - width, Math.max(0, m.left))), top: round(Math.min(1 - height, Math.max(0, m.top))) };
}
