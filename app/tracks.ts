/**
 * Built-in tracks for the sync prototype, made from Web Audio oscillators and
 * noise so nothing is uploaded or stored. Each track is a 4-bar loop of
 * 16th-note steps at 124 BPM; a deck's pitch speeds the whole loop up or down.
 */

export const BASE_BPM = 124;
export const STEPS = 64;

export interface Voice {
  kind: "kick" | "hat" | "clap" | "bass" | "stab";
  vel: number;
  notes?: number[];
}

export interface Track {
  name: string;
  step(step: number): Voice[];
}

const bassLine = [45, 45, 48, 43];
const chords = [
  [57, 60, 64],
  [57, 60, 64],
  [55, 59, 62],
  [53, 57, 60],
];

export const TRACKS: Track[] = [
  {
    name: "pulse",
    step(s) {
      const out: Voice[] = [];
      if (s % 4 === 0) out.push({ kind: "kick", vel: 1 });
      if (s % 4 === 2) out.push({ kind: "hat", vel: 0.8 });
      if (s % 8 === 4) out.push({ kind: "clap", vel: 0.7 });
      return out;
    },
  },
  {
    name: "roll",
    step(s) {
      const out: Voice[] = [];
      const bar = Math.floor(s / 16);
      if (s % 4 === 0) out.push({ kind: "kick", vel: 0.9 });
      else out.push({ kind: "bass", vel: 0.55, notes: [bassLine[bar]] });
      out.push({ kind: "hat", vel: s % 2 ? 0.25 : 0.45 });
      return out;
    },
  },
  {
    name: "stab",
    step(s) {
      const out: Voice[] = [];
      const bar = Math.floor(s / 16);
      if (s % 4 === 0) out.push({ kind: "kick", vel: 0.85 });
      if (s % 16 === 3 || s % 16 === 6 || s % 16 === 11) out.push({ kind: "stab", vel: 0.5, notes: chords[bar] });
      if (s % 4 === 2) out.push({ kind: "hat", vel: 0.5 });
      return out;
    },
  },
];

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

let noise: AudioBuffer | null = null;
function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  if (noise) return noise;
  noise = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return noise;
}

/** Plays one voice at audio time `t`, returns the sources so they can be cut. */
export function play(ctx: BaseAudioContext, out: AudioNode, voice: Voice, t: number): AudioScheduledSourceNode[] {
  const g = ctx.createGain();
  g.connect(out);
  const v = voice.vel;
  switch (voice.kind) {
    case "kick": {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(150, t);
      o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
      g.gain.setValueAtTime(v, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      o.connect(g);
      o.start(t);
      o.stop(t + 0.36);
      return [o];
    }
    case "hat":
    case "clap": {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(ctx);
      const f = ctx.createBiquadFilter();
      f.type = voice.kind === "hat" ? "highpass" : "bandpass";
      f.frequency.value = voice.kind === "hat" ? 7000 : 1400;
      const len = voice.kind === "hat" ? 0.05 : 0.18;
      g.gain.setValueAtTime(v * (voice.kind === "hat" ? 0.35 : 0.6), t);
      g.gain.exponentialRampToValueAtTime(0.001, t + len);
      src.connect(f);
      f.connect(g);
      src.start(t);
      src.stop(t + len + 0.01);
      return [src];
    }
    case "bass": {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = hz(voice.notes![0]);
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.setValueAtTime(900, t);
      f.frequency.exponentialRampToValueAtTime(200, t + 0.1);
      g.gain.setValueAtTime(v * 0.5, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      o.connect(f);
      f.connect(g);
      o.start(t);
      o.stop(t + 0.12);
      return [o];
    }
    case "stab": {
      const sources: AudioScheduledSourceNode[] = [];
      g.gain.setValueAtTime(v * 0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      for (const n of voice.notes!) {
        const o = ctx.createOscillator();
        o.type = "square";
        o.frequency.value = hz(n);
        o.connect(g);
        o.start(t);
        o.stop(t + 0.26);
        sources.push(o);
      }
      return sources;
    }
  }
}
