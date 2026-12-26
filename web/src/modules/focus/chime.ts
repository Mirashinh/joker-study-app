/** End signal, synthesised here: three short bell notes. */
let audio: AudioContext | null = null;

/** Call during a click: the browser blocks sound before that. */
export function unlock() {
  audio ??= new AudioContext();
  if (audio.state !== "running") void audio.resume();
}

export const canChime = () => audio?.state === "running";

export function chime() {
  if (!audio || !canChime()) return;
  const start = audio.currentTime + 0.02;
  const out = audio.createGain();
  out.gain.value = 0.22;
  out.connect(audio.destination);
  for (const [pitch, delay] of [[587.33, 0], [880, 0.16], [739.99, 0.34]] as const) {
    for (const [ratio, volume, length] of [[1, 0.8, 1.3], [2.76, 0.18, 0.35]] as const) {
      const at = start + delay;
      const tone = audio.createOscillator();
      const level = audio.createGain();
      tone.frequency.value = pitch * ratio;
      level.gain.setValueAtTime(0, at);
      level.gain.linearRampToValueAtTime(volume, at + 0.008);
      level.gain.exponentialRampToValueAtTime(0.001, at + length);
      tone.connect(level).connect(out);
      tone.start(at);
      tone.stop(at + length + 0.1);
    }
  }
}
