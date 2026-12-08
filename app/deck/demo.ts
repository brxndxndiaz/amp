/**
 * Two demo tracks rendered in the browser, so the deck can be tried without
 * picking a file. Four 4-bar sections are rendered once each (intro, groove,
 * breakdown, drop) and laid end to end into a 64-bar track, which keeps
 * rendering to a few seconds even on a phone.
 */
import { play, type Voice } from "../tracks";

export interface DemoTrack {
  id: string;
  name: string;
  bpm: number;
  root: number;
}

export const DEMOS: DemoTrack[] = [
  { id: "demo-pulse", name: "demo · pulse", bpm: 124, root: 45 }, // A minor
  { id: "demo-roll", name: "demo · roll", bpm: 126, root: 50 },   // D minor
];

const SR = 44100;
const LEAD_IN = 0.3;
const TAIL = 0.5;
type Section = "intro" | "groove" | "breakdown" | "drop";
/** 16 blocks of 4 bars = 64 bars. */
const ARRANGEMENT: Section[] = ["intro", "intro", "intro", "intro", "groove", "groove", "groove", "groove", "breakdown", "breakdown", "drop", "drop", "drop", "drop", "drop", "drop"];

export async function renderDemo(t: DemoTrack): Promise<AudioBuffer> {
  const beat = 60 / t.bpm;
  const blockSec = 16 * beat;
  const blocks = new Map<Section, AudioBuffer>();
  for (const s of new Set(ARRANGEMENT)) blocks.set(s, await renderBlock(t, s, beat));
  const total = Math.ceil((LEAD_IN + ARRANGEMENT.length * blockSec + TAIL) * SR);
  const out = new AudioBuffer({ numberOfChannels: 2, length: total, sampleRate: SR });
  ARRANGEMENT.forEach((s, i) => {
    const src = blocks.get(s)!;
    const at = Math.round((LEAD_IN + i * blockSec) * SR);
    for (let c = 0; c < 2; c++) {
      const d = out.getChannelData(c), b = src.getChannelData(c);
      for (let j = 0; j < b.length && at + j < total; j++) d[at + j] += b[j];
    }
  });
  return out;
}

async function renderBlock(t: DemoTrack, section: Section, beat: number): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil((16 * beat + TAIL) * SR), SR);
  const out = ctx.createGain();
  out.gain.value = 0.7;
  out.connect(ctx.destination);
  const r = t.root;
  const chords = [[r + 12, r + 15, r + 19], [r + 12, r + 15, r + 19], [r + 10, r + 14, r + 17], [r + 8, r + 12, r + 15]];
  const bassline = [r, r, r + 3, r - 2];
  const kick = section !== "breakdown";
  const bass = section === "groove" || section === "drop";
  const stabs = section === "breakdown" || section === "drop";
  for (let bar = 0; bar < 4; bar++) {
    for (let s = 0; s < 16; s++) {
      const time = (bar * 16 + s) * (beat / 4);
      const v: Voice[] = [];
      if (kick && s % 4 === 0) v.push({ kind: "kick", vel: 1 });
      if (s % 4 === 2) v.push({ kind: "hat", vel: 0.6 });
      if (section === "drop" && s % 2 === 1) v.push({ kind: "hat", vel: 0.25 });
      if (kick && s % 8 === 4) v.push({ kind: "clap", vel: 0.55 });
      if (bass && s % 4 !== 0) v.push({ kind: "bass", vel: 0.6, notes: [bassline[bar]] });
      if (stabs && (s === 3 || s === 6 || s === 11)) v.push({ kind: "stab", vel: 0.55, notes: chords[bar] });
      for (const voice of v) play(ctx, out, voice, time);
    }
  }
  return ctx.startRendering();
}
