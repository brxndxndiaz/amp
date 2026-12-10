/**
 * Intro and outro, as Mixxx marks them: where the track starts and where its
 * body comes in (INTRO START / END), where the body ends and where the sound
 * stops (OUTRO START / END). amp guesses them from the analysis (the waveform's
 * energy, on the beat grid's bars, in 8-bar phrases); a DJ sets them by hand on
 * the pads (INTRO/OUTRO mode), and those are kept with the track.
 */
import type { AnalysisResult } from "./types";

export interface Marks { introStart: number | null; introEnd: number | null; outroStart: number | null; outroEnd: number | null }
export const MARK_NAMES: (keyof Marks)[] = ["introStart", "introEnd", "outroStart", "outroEnd"];
export const noMarks = (): Marks => ({ introStart: null, introEnd: null, outroStart: null, outroEnd: null });

/** A phrase (8 bars) counts as the body when its energy reaches this share of the track's loud level. */
const BODY = 0.8;
/** Sound starts and stops where the energy crosses this share of the track's peak. */
const SOUND = 0.06;
const PHRASE_BARS = 8;

export function cleanMarks(m: unknown, duration = Infinity): Marks {
  const out = noMarks();
  if (!m || typeof m !== "object") return out;
  for (const k of MARK_NAMES) {
    const v = (m as Record<string, unknown>)[k];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= duration) out[k] = v;
  }
  return out;
}

export function guessMarks(a: AnalysisResult): Marks {
  const g = a.grid;
  const n = Math.min(a.bands.low.length, a.bands.mid.length, a.bands.high.length);
  if (!g || n < 16) return noMarks();
  const dt = a.block / a.sampleRate, duration = n * dt;
  const e = new Float32Array(n);
  let peak = 0;
  for (let i = 0; i < n; i++) { e[i] = a.bands.low[i] + a.bands.mid[i] + a.bands.high[i]; if (e[i] > peak) peak = e[i]; }
  if (!peak) return noMarks();
  let firstI = 0, lastI = n - 1;
  while (firstI < n && e[firstI] < SOUND * peak) firstI++;
  while (lastI > firstI && e[lastI] < SOUND * peak) lastI--;
  const first = firstI * dt, last = (lastI + 1) * dt;

  // Bars: the grid's "1"s.
  const beat = 60 / g.bpm, bar = 4 * beat;
  const one0 = g.first + ((((g.downbeat % 4) + 4) % 4) - 4) * beat;
  const barAt = (k: number) => one0 + k * bar;
  const nearestBar = (t: number) => barAt(Math.round((t - one0) / bar));
  const mean = (t0: number, t1: number) => {
    const i0 = Math.max(0, Math.floor(t0 / dt)), i1 = Math.min(n, Math.ceil(t1 / dt));
    let s = 0;
    for (let i = i0; i < i1; i++) s += e[i];
    return i1 > i0 ? s / (i1 - i0) : 0;
  };

  const introStart = Math.max(0, nearestBar(first) <= first + beat ? nearestBar(first) : nearestBar(first) - bar);
  const outroEnd = Math.min(duration, nearestBar(last) >= last - beat ? nearestBar(last) : nearestBar(last) + bar);
  const phrase = PHRASE_BARS * bar;
  const phrases: { t: number; e: number }[] = [];
  for (let t = introStart; t + bar <= outroEnd + 1e-6; t += phrase) phrases.push({ t, e: mean(t, Math.min(t + phrase, outroEnd)) });
  if (phrases.length < 3) return { introStart, introEnd: null, outroStart: null, outroEnd };
  // The loud level: the 75th percentile of the phrases.
  const sorted = phrases.map((p) => p.e).sort((x, y) => x - y);
  const loud = sorted[Math.floor(sorted.length * 0.75)];
  const body = phrases.findIndex((p) => p.e >= BODY * loud);
  let lastBody = -1;
  for (let i = phrases.length - 1; i >= 0; i--) if (phrases[i].e >= BODY * loud) { lastBody = i; break; }
  const introEnd = body > 0 ? phrases[body].t : null;
  const outroStart = lastBody >= 0 && lastBody < phrases.length - 1 ? phrases[lastBody + 1].t : null;
  return { introStart, introEnd, outroStart: outroStart !== null && outroStart < outroEnd - bar / 2 ? outroStart : null, outroEnd };
}
