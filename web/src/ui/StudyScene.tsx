import type { ReactNode } from "react";
import { type Mood, Scene } from ".";
import { StudyCafe } from "./StudyCafe";
import { StudyDrawing } from "./StudyDrawing";
import "./study.css";

export type SceneSource = "dessin" | "juno" | "illustration";

export const SCENE_SOURCES: { id: SceneSource; label: string; note: string }[] = [
  { id: "dessin", label: "Milo at the café", note: "Animated scene, looping until the session ends." },
  { id: "juno", label: "Juno in the attic", note: "Animated scene, looping until the session ends." },
  { id: "illustration", label: "Your picture", note: "The image named cafe in the theme folder, still." },
];

/** Session scene. The text sits on the left, the character on the right. */
export function StudyScene({ mood, source = "dessin", still = false, className = "", children }:
  { mood: Mood; source?: SceneSource; still?: boolean; className?: string; children: ReactNode }) {
  const cls = `${className} ${still ? "still" : ""}`;

  if (source === "illustration") return <Scene image="cafe" mood={mood} focus="70% 30%" className={cls}>{children}</Scene>;
  return (
    <div className={`study ${source} ${mood} ${cls}`}>
      <div className="study-frame">{source === "juno" ? <StudyDrawing mood={mood} /> : <StudyCafe mood={mood} />}</div>
      <div className="study-veil" />
      {children}
    </div>
  );
}
