import { useState } from "react";
import { Bubble, Button, Field, type Mood, Panel, Portrait, RansomTitle, Scene } from "../ui";
import { SCENE_SOURCES, type SceneSource, StudyScene } from "../ui/StudyScene";
import "./style.css";

const MOODS: Record<Mood, { label: string; clock: string; tag: string; image: string; alt: string; line: string }> = {
  focus: { label: "Work", clock: "32:10", tag: "Focus", image: "focus", alt: "Portrait for focus time", line: "32 minutes left. Stay on target." },
  over: { label: "Overtime", clock: "+04:27", tag: "Overtime", image: "overtime", alt: "Portrait for overtime", line: "Time is up. You can stop whenever you like." },
  pause: { label: "Break", clock: "08:41", tag: "Break", image: "mascot", alt: "Pip", line: "Stand up, drink some water. I'll keep your seat." },
};

/** Demo page: it sets the style before the screens. */
export function StylePage() {
  const [mood, setMood] = useState<Mood>("focus");
  const [source, setSource] = useState<SceneSource>("dessin");
  const [pick, setPick] = useState(1);
  const m = MOODS[mood];
  return (
    <>
      <Scene image="home" mood="pause" focus="50% 20%" className="hero">
        <RansomTitle text="Joker Study app" size="clamp(2.6rem, 7vw, 5.4rem)" />
        <p>Make time. Keep what you learn.</p>
      </Scene>
      <div className="page">
        <div className="moods" role="group" aria-label="Scene state">
          {(Object.keys(MOODS) as Mood[]).map((k) => (
            <Button key={k} look={k === mood ? "main" : "quiet"} aria-pressed={k === mood} onClick={() => setMood(k)}>{MOODS[k].label}</Button>
          ))}
        </div>
        <StudyScene mood={mood} source={source} className="mock">
          <div><div className="tag">{m.tag}</div><p className="aim">Review vector spaces</p></div>
          <div className="clock">{m.clock}</div>
          <div className="low">
            <div className="who"><Portrait image={m.image} alt={m.alt} size={130} /><Bubble>{m.line}</Bubble></div>
            <div className="moods"><Button look="quiet">Pause</Button><Button look={mood === "over" ? "dark" : "main"}>Finish</Button></div>
          </div>
        </StudyScene>
        <div className="moods" role="group" aria-label="Scene background">
          {SCENE_SOURCES.map((s) => <Button key={s.id} small look={s.id === source ? "main" : "quiet"} aria-pressed={s.id === source} onClick={() => setSource(s.id)}>{s.label}</Button>)}
        </div>
        <p className="muted">{SCENE_SOURCES.find((s) => s.id === source)?.note}</p>
        <div className="cols">
          <Panel tag="Light panel">
            <Field label="Goal"><input className="input" placeholder="What do you want to finish?" /></Field>
            <div className="actions"><Button>Start</Button><Button look="dark">Settings</Button></div>
          </Panel>
          <Panel tone="ink" tag="List">
            <ul className="menu">
              {["Linear algebra", "Biology", "Philosophy", "English"].map((s, i) => (
                <li key={s}><button aria-pressed={i === pick} onClick={() => setPick(i)}>{s}</button></li>
              ))}
            </ul>
          </Panel>
          <Panel tone="red" tag="Accent panel">
            <p>For a result or a success. Body text stays in Barlow, easy to read for long.</p>
          </Panel>
        </div>
        <div className="swatches" aria-label="Palette">
          {[["Ink", "--ink", "#fff"], ["Paper", "--paper", "#000"], ["Accent", "--red", "#fff"], ["Deep accent", "--red-deep", "#fff"], ["Cyan", "--cyan", "#000"], ["Yellow", "--yellow", "#000"]].map(([name, v, c]) => (
            <div key={v} style={{ background: `var(${v})`, color: c }}>{name}</div>
          ))}
        </div>
        <Panel tone="ink" tag="Credits">
          <p>Milo, Juno, Pip and the study scenes are original drawings made for this app. Pictures you add to the theme folder stay on your computer.</p>
          <p className="muted">Fonts under the OFL licence: Anton, Archivo Black, Abril Fatface, Barlow.</p>
          <p className="muted">Copyright © 2026 Mirashinh. Free software under the AGPL-3.0 or later, without warranty.{" "}
            <a href="https://github.com/Mirashinh/joker-study-app" target="_blank" rel="noreferrer">Source code, licence and libraries used</a></p>
        </Panel>
      </div>
    </>
  );
}
