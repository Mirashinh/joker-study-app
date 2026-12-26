import type { ReactNode } from "react";
import { type Mood, Scene } from ".";
import { StudyDrawing } from "./StudyDrawing";
import "./study.css";

export type SceneSource = "dessin" | "illustration";

export const SCENE_SOURCES: { id: SceneSource; label: string; note: string }[] = [
  { id: "dessin", label: "Juno in the attic", note: "Animated scene, looping until the session ends." },
  { id: "illustration", label: "Your picture", note: "The image named cafe in the theme folder, still." },
];

/** Session scene. The text sits on the left, the character on the right. */
export function StudyScene({ mood, source = "dessin", still = false, className = "", children }:
  { mood: Mood; source?: SceneSource; still?: boolean; className?: string; children: ReactNode }) {
  const cls = `${className} ${still ? "still" : ""}`;

  if (source === "illustration") return <Scene image="cafe" mood={mood} focus="70% 30%" className={cls}>{children}</Scene>;
  return (
    <div className={`study ${mood} ${cls}`}>
      <div className="study-frame"><StudyDrawing mood={mood} /></div>
      <div className="study-veil" />
      {children}
    </div>
  );
}
