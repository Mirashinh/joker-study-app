import { type ButtonHTMLAttributes, type CSSProperties, type ReactNode, useEffect, useRef } from "react";
import { useThemeImage } from "../core/theme";
import { Pip } from "./StudyDrawing";

type Style = CSSProperties & Record<`--${string}`, string | number>;

/** Title in cut-out letters. Reserved for large titles. */
export function RansomTitle({ text, size = "3rem", as: Tag = "h1" }: { text: string; size?: string; as?: "h1" | "h2" | "div" }) {
  let seed = [...text].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
  const next = (n: number) => (seed = (seed * 1103515245 + 12345) >>> 0, (seed >>> 8) % n);
  let last = -1;
  return (
    <Tag className="ransom" style={{ "--size": size } as Style}>
      <span className="sr">{text}</span>
      {[...text].map((c, i) => {
        if (c === " ") return <span key={i} className="gap" aria-hidden />;
        let kind = next(5);
        if (kind === last) kind = (kind + 1) % 5;
        last = kind;
        const style: Style = { "--r": `${next(13) - 6}deg`, "--y": `${(next(9) - 4) / 100}em`, "--s": `${0.88 + next(26) / 100}em` };
        return <i key={i} className={"abcde"[kind]} style={style} aria-hidden>{next(3) ? c.toUpperCase() : c.toLowerCase()}</i>;
      })}
    </Tag>
  );
}

export function Button({ look = "main", small, className = "", type = "button", ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { look?: "main" | "quiet" | "dark"; small?: boolean }) {
  return <button type={type} className={`btn ${look} ${small ? "small" : ""} ${className}`} {...rest} />;
}

/** `flat`: no cut-out shape, for long reading areas. */
export function Panel({ tone = "paper", tag, flat, className = "", children, style }:
  { tone?: "paper" | "ink" | "red"; tag?: ReactNode; flat?: boolean; className?: string; children: ReactNode; style?: CSSProperties }) {
  return (
    <section className={`panel ${tone} ${flat ? "flat" : ""} ${className}`} style={style}>
      {tag && <div className="tag">{tag}</div>}
      {children}
    </section>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

export function Notice({ kind = "info", children, action }: { kind?: "info" | "error" | "ok"; children: ReactNode; action?: ReactNode }) {
  return <div className={`notice ${kind}`} role={kind === "error" ? "alert" : "status"}><div>{children}</div>{action}</div>;
}

/** Round portrait from theme/. Never exceed 400 px. */
export function Portrait({ image, alt, size = 160 }: { image: string; alt: string; size?: number }) {
  const src = useThemeImage(image);
  return (
    <div className="portrait" style={{ "--size": `${size}px` } as Style}>
      {src ? <img src={src} alt={alt} /> : <div className="none" role="img" aria-label={alt}><Pip /></div>}
    </div>
  );
}

export function Bubble({ children }: { children: ReactNode }) {
  return <div className="bubble">{children}</div>;
}

export type Mood = "focus" | "over" | "pause";

/** Full-frame background. Without an image in theme/, a plain background takes over. */
export function Scene({ image, mood, focus, className = "", children }:
  { image: string; mood: Mood; focus?: string; className?: string; children: ReactNode }) {
  const src = useThemeImage(image);
  return (
    <div className={`scene ${mood} ${className}`}>
      <div className="image" style={{ backgroundImage: src && `url("${src}")`, "--focus": focus ?? "50% 30%" } as Style} />
      <div className="veil" />
      <div className="dots" />
      {children}
    </div>
  );
}

/** A nested dialog closing does not close this one: React bubbles "close". */
export function Dialog({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) ref.current?.showModal();
    else ref.current?.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={(e) => e.target === e.currentTarget && onClose()} aria-label={title}>
      {open && <Panel tag={title}>{children}</Panel>}
    </dialog>
  );
}
