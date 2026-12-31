// The sound of the video, made here from plain tones: no recorded music, so
// nobody's copyright. A calm four-chord bed, a soft whoosh at each change and a
// small chime at the start and end. For a crash or deaths: one low, quiet tone.
import { END, INTRO, STORY, length } from "./timing.mjs";

export const RATE = 44_100;
const note = (n) => 440 * 2 ** ((n - 69) / 12);
const CHORDS = [[50, 57, 62, 66, 69], [47, 54, 59, 62, 66], [43, 50, 55, 59, 66], [45, 52, 57, 61, 64]]; // D, Bm, G, A

/** 16-bit stereo WAV as long as the video. */
export function sound(script) {
  const seconds = length(script), n = Math.round(seconds * RATE);
  const L = new Float32Array(n), R = new Float32Array(n);
  const add = (from, dur, fn, pan = 0) => {
    const a = Math.max(0, Math.round(from * RATE)), b = Math.min(n, Math.round((from + dur) * RATE));
    for (let i = a; i < b; i++) { const t = i / RATE - from, v = fn(t); L[i] += v * (1 - Math.max(0, pan)); R[i] += v * (1 + Math.min(0, pan)); }
  };
  const swell = (t, dur, up, down) => Math.min(1, t / up) * Math.min(1, Math.max(0, dur - t) / down);
  const tone = (t, f) => Math.sin(2 * Math.PI * f * t) + 0.22 * Math.sin(4 * Math.PI * f * t) + 0.07 * Math.sin(6 * Math.PI * f * t);

  if (script.grave) {
    for (const [f, pan] of [[note(38), 0], [note(45), -0.3], [note(50), 0.3]]) add(0, seconds, (t) => 0.05 * swell(t, seconds, 2, 2.5) * Math.sin(2 * Math.PI * f * t) * (0.85 + 0.15 * Math.sin(t * 0.8)), pan);
  } else {
    const bar = 4;
    for (let i = 0; i * bar < seconds + 1; i++) {
      const from = i * bar - 1, chord = CHORDS[i % 4]; // changes with the stories: 3, 7, 11 ...
      chord.forEach((k, j) => { const f = note(k), pan = (j - 2) * 0.22; add(from, bar + 0.8, (t) => 0.036 * swell(t, bar + 0.8, 0.7, 0.8) * (tone(t, f * 0.9985) + tone(t, f * 1.0015)) * 0.5, pan); });
      add(from, bar, (t) => 0.07 * swell(t, bar, 0.03, 1.2) * Math.sin(2 * Math.PI * note(chord[0] - 12) * t));
      for (let s = 0; s < 8; s++) { const f = note(chord[[1, 2, 3, 4, 3, 2, 4, 3][s]] + 12); add(from + s * 0.5, 1.1, (t) => 0.05 * Math.min(1, t / 0.006) * Math.exp(-t * 4.5) * tone(t, f), s % 2 ? 0.45 : -0.45); }
    }
    let seed = 7; const noise = () => ((seed = (seed * 16807) % 2147483647) / 1073741823.5) - 1;
    for (let i = 0; i <= script.stories.length; i++) { let low = 0; add(INTRO + i * STORY - 0.35, 0.7, (t) => { const k = Math.sin((Math.PI * t) / 0.7); low += (0.04 + 0.2 * k) * (noise() - low); return 0.16 * k * k * low; }); }
    for (const from of [0.35, seconds - END + 0.3]) [74, 78, 81].forEach((k, j) => add(from + j * 0.11, 1.8, (t) => 0.075 * Math.min(1, t / 0.004) * Math.exp(-t * 2.6) * tone(t, note(k)), (j - 1) * 0.4));
  }

  let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const level = (script.grave ? 0.12 : 0.6) / (peak || 1);
  const wav = Buffer.alloc(44 + n * 4);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 4, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22); wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { const e = Math.min(1, i / RATE / 0.4, (n - i) / RATE / 1.2) * level * 32767; wav.writeInt16LE(Math.round(L[i] * e), 44 + i * 4); wav.writeInt16LE(Math.round(R[i] * e), 46 + i * 4); }
  return wav;
}
