import { type ReactNode, useEffect, useRef } from "react";
import { useThemeImage } from "../core/theme";
import { type Mood, Scene } from ".";
import { StudyCafe } from "./StudyCafe";
import { StudyDrawing } from "./StudyDrawing";
import "./study.css";

export type SceneSource = "dessin" | "juno" | "illustration" | "clip";

export const SCENE_SOURCES: { id: SceneSource; label: string; note: string }[] = [
  { id: "dessin", label: "Milo at the café", note: "Animated scene, looping until the session ends." },
  { id: "juno", label: "Juno in the attic", note: "Animated scene, looping until the session ends." },
  { id: "illustration", label: "Your picture", note: "The image named cafe in the theme folder, still." },
  { id: "clip", label: "Study and break videos", note: "The study and break videos in the theme folder loop without sound. Milo is the fallback when the study video is missing." },
];

const video = (file?: string) => (file && /\.(mp4|webm|mov)$/i.test(file) ? file : undefined);

/** Session scene. The text sits on the left, the character on the right. */
export function StudyScene({ mood, source = "dessin", still = false, className = "", children }:
  { mood: Mood; source?: SceneSource; still?: boolean; className?: string; children: ReactNode }) {
  const study = video(useThemeImage("study")), rest = video(useThemeImage("break"));
  const resting = mood === "pause" && !!rest;
  const clip = source === "clip" && study ? (resting ? rest : study) : undefined;
  const cls = `${className} ${still ? "still" : ""}`;

  if (source === "illustration") return <Scene image="cafe" mood={mood} focus="70% 30%" className={cls}>{children}</Scene>;
  return (
    <div className={`study ${clip ? (resting ? "clip rest" : "clip") : source === "juno" ? "juno" : "dessin"} ${mood} ${cls}`}>
      <div className="study-frame">{clip ? <Clip key={clip} src={clip} still={still} /> : source === "juno" ? <StudyDrawing mood={mood} /> : <StudyCafe mood={mood} />}</div>
      <div className="study-veil" />
      {children}
    </div>
  );
}

/** Silent looping video. It stays still when animations are off, in the app or on the Mac. */
function Clip({ src, still }: { src: string; still: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => {
      if (still || calm.matches) ref.current?.pause();
      else void ref.current?.play().catch(() => {});
    };
    apply();
    calm.addEventListener("change", apply);
    return () => calm.removeEventListener("change", apply);
  }, [src, still]);
  return <video ref={ref} className="study-clip" src={src} muted loop playsInline preload="auto" disablePictureInPicture aria-hidden tabIndex={-1} />;
}
