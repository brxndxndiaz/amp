/**
 * Runs once per track, on the phone that adds it, off the main thread.
 * In: mono audio at 44.1 kHz (what Essentia's rhythm tools expect).
 * Out: the beat grid, the key, and three band envelopes for the waveform.
 * Essentia (AGPL-3.0) does the beats and the key; the rest is plain maths.
 */
// @ts-expect-error: the ES build has no type declarations
import { EssentiaWASM } from "essentia.js/dist/essentia-wasm.es.js";
// @ts-expect-error: as above
import Essentia from "essentia.js/dist/essentia.js-core.es.js";

import { fitGrid, toKeyCode } from "./grid";
import { loudness } from "./loudness";
import { ANALYSIS_VERSION, type AnalysisResult } from "./types";

const SR = 44100;
/** Seconds of a long track Essentia's beat tracker listens to. */
const RHYTHM_WINDOW = 60;
/** Samples per waveform point: about 2.9 ms, finer than a screen pixel at 8 beats. */
export const BLOCK = 128;

let essentia: any = null;

self.onmessage = (e: MessageEvent<{ pcm: Float32Array }>) => {
  const { pcm } = e.data;
  const t0 = performance.now();
  const bands = envelopes(pcm);
  // The waveform goes out at once (a copy): the deck draws it while the beats are still being found.
  post({ stage: "waveform", wave: { low: bands.low.slice(), mid: bands.mid.slice(), high: bands.high.slice() } });
  if (!essentia) essentia = new Essentia(EssentiaWASM);
  const signal = essentia.arrayToVector(pcm);

  // Essentia's beat tracker is most of the time (about 4 s per minute of audio on a fast laptop).
  // On a long track it listens to a minute from the middle, where the drums are; the
  // whole track's transients then set the grid's tempo and phase (alignToTransients).
  const tw = performance.now();
  const span = RHYTHM_WINDOW * SR;
  const from = pcm.length > span * 1.25 ? Math.floor((pcm.length - span) / 2) : 0;
  const part = from ? essentia.arrayToVector(pcm.subarray(from, from + span)) : signal;
  const rhythm = essentia.RhythmExtractor2013(part, 208, "multifeature", 40);
  if (part !== signal) part.delete?.();
  const tr = performance.now();
  const ticks: number[] = Array.from(essentia.vectorToArray(rhythm.ticks) as Float32Array, (t) => t + from / SR);
  const grid = fitGrid(ticks, rhythm.bpm, rhythm.confidence, pcm, SR);
  const tg = performance.now();
  post({ stage: "grid" });

  const k = essentia.KeyExtractor(signal, true, 4096, 4096, 12, 3500, 60, 25, 0.2, "edma", SR);
  signal.delete?.();

  const result: AnalysisResult = {
    v: ANALYSIS_VERSION,
    grid,
    key: { name: `${k.key} ${k.scale}`, code: toKeyCode(k.key, k.scale), strength: k.strength },
    bands,
    lufs: loudness(pcm),
    block: BLOCK,
    sampleRate: SR,
    ms: Math.round(performance.now() - t0),
    debug: { ticks, essentiaBpm: rhythm.bpm, stages: { wave: Math.round(tw - t0), rhythm: Math.round(tr - tw), fit: Math.round(tg - tr), key: Math.round(performance.now() - tg) } } as any,
  };
  (self as unknown as Worker).postMessage({ result }, [bands.low.buffer, bands.mid.buffer, bands.high.buffer]);
};

function post(msg: unknown) {
  (self as unknown as Worker).postMessage(msg);
}

/** Peak level per block in three bands: lows (kick, bass), mids, highs (hats). */
function envelopes(x: Float32Array) {
  const n = Math.ceil(x.length / BLOCK);
  const low = new Float32Array(n), mid = new Float32Array(n), high = new Float32Array(n);
  const lp = biquad("lowpass", 200), hp = biquad("highpass", 2500);
  const bpLo = biquad("highpass", 200), bpHi = biquad("lowpass", 2500);
  for (let b = 0; b < n; b++) {
    let l = 0, m = 0, h = 0;
    const end = Math.min(x.length, (b + 1) * BLOCK);
    for (let i = b * BLOCK; i < end; i++) {
      const s = x[i];
      const lo = Math.abs(lp(s)), hi = Math.abs(hp(s)), md = Math.abs(bpHi(bpLo(s)));
      if (lo > l) l = lo;
      if (md > m) m = md;
      if (hi > h) h = hi;
    }
    low[b] = l; mid[b] = m; high[b] = h;
  }
  return { low: toBytes(low), mid: toBytes(mid), high: toBytes(high) };
}

/** 0..255, scaled to the band's loud end (99.5th percentile) so one spike doesn't flatten it. */
function toBytes(a: Float32Array): Uint8Array {
  const sorted = Float32Array.from(a).sort();
  const top = sorted[Math.floor(sorted.length * 0.995)] || 1;
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = Math.min(255, Math.round((a[i] / top) * 255));
  return out;
}

/** RBJ cookbook biquad, Q 0.707. */
function biquad(type: "lowpass" | "highpass", f: number) {
  const w = (2 * Math.PI * f) / SR, cos = Math.cos(w), alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = (type === "lowpass" ? (1 - cos) / 2 : (1 + cos) / 2) / a0;
  const b1 = (type === "lowpass" ? 1 - cos : -(1 + cos)) / a0;
  const b2 = b0, a1 = (-2 * cos) / a0, a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x: number) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

