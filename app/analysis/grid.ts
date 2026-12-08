import type { FittedGrid } from "./types";

/**
 * Essentia gives beat times (ticks) and a rounded BPM. A DJ grid needs one
 * exact tempo and one first beat, so: take the typical gap between ticks,
 * number every tick by its beat, and fit one straight line through them,
 * twice, dropping ticks that miss the first fit by more than 30 ms.
 */
export function fitGrid(ticks: number[], bpm: number, confidence: number, pcm: Float32Array, sr: number): FittedGrid | null {
  if (ticks.length < 8) return null;
  // Essentia's own tempo is close; a median gap drifts over hundreds of beats.
  const gaps = ticks.slice(1).map((t, i) => t - ticks[i]).sort((a, b) => a - b);
  let period = bpm > 0 ? 60 / bpm : gaps[Math.floor(gaps.length / 2)];
  let origin = ticks[0];
  for (let pass = 0; pass < 2; pass++) {
    const pts: [number, number][] = [];
    for (const t of ticks) {
      const k = Math.round((t - origin) / period);
      const predicted = origin + k * period;
      if (pass === 0 || Math.abs(t - predicted) < 0.03) pts.push([k, t]);
    }
    if (pts.length < 8) break;
    const n = pts.length;
    const mx = pts.reduce((a, p) => a + p[0], 0) / n;
    const my = pts.reduce((a, p) => a + p[1], 0) / n;
    let sxy = 0, sxx = 0;
    for (const [k, t] of pts) { sxy += (k - mx) * (t - my); sxx += (k - mx) ** 2; }
    period = sxy / sxx;
    origin = my - period * mx;
  }
  // Keep the tempo in DJ range.
  let exactBpm = 60 / period;
  while (exactBpm < 70) { exactBpm *= 2; period /= 2; }
  while (exactBpm > 180) { exactBpm /= 2; period *= 2; }
  let first = ((origin % period) + period) % period;

  // How well the detected beats agree with one straight grid.
  let hits = 0;
  for (const t of ticks) {
    const k = Math.round((t - first) / period);
    if (Math.abs(t - (first + k * period)) < 0.02) hits++;
  }
  const fit = hits / ticks.length;
  // Beat trackers sometimes lock onto the off-beat (the hats). In dance music
  // the kick is on the beat, so keep whichever phase has more low end.
  if (lowOnsets(pcm, sr, first + period / 2, period) > lowOnsets(pcm, sr, first, period) * 1.15) {
    first = (first + period / 2) % period;
  }
  // Then slide the grid up to 30 ms either way, onto where the kicks start.
  let best = first, bestScore = -1;
  for (let d = -0.03; d <= 0.0301; d += 0.001) {
    const score = lowOnsets(pcm, sr, first + d, period, 0.012);
    if (score > bestScore) { bestScore = score; best = first + d; }
  }
  first = ((best % period) + period) % period;

  return {
    bpm: Math.round(exactBpm * 100) / 100,
    first,
    downbeat: downbeat(pcm, sr, first, period),
    fit,
    confidence,
    unsure: fit < 0.8 || confidence < 2,
  };
}

/**
 * Which of every 4 beats is the "1": the phase whose beats start the most
 * new energy (in dance music, new parts tend to enter on the 1). A guess;
 * the grid editor's "set this beat as 1" fixes it.
 */
function downbeat(pcm: Float32Array, sr: number, first: number, period: number): number {
  const win = Math.round(0.05 * sr);
  const score = [0, 0, 0, 0];
  const energy = (at: number) => {
    let e = 0;
    const s = Math.round(at * sr);
    for (let i = Math.max(0, s); i < Math.min(pcm.length, s + win); i++) e += pcm[i] * pcm[i];
    return e;
  };
  let prev = 0;
  for (let k = 0; first + k * period < pcm.length / sr; k++) {
    const e = energy(first + k * period);
    score[k % 4] += Math.max(0, e - prev);
    prev = e;
  }
  return score.indexOf(Math.max(...score));
}

/** Rise in low-end energy (under ~150 Hz) right at each beat of a grid. */
function lowOnsets(pcm: Float32Array, sr: number, first: number, period: number, window = 0.03): number {
  const a = Math.exp((-2 * Math.PI * 150) / sr);
  const win = Math.round(window * sr);
  let total = 0;
  for (let t = first; t < pcm.length / sr; t += period) {
    const s = Math.round(t * sr);
    let y = 0, before = 0, after = 0;
    for (let i = Math.max(0, s - win); i < Math.min(pcm.length, s + win); i++) {
      y = (1 - a) * pcm[i] + a * y;
      if (i < s) before += y * y; else after += y * y;
    }
    total += Math.max(0, after - before);
  }
  return total;
}

const MINOR: Record<string, number> = { "G#": 1, Ab: 1, "D#": 2, Eb: 2, "A#": 3, Bb: 3, F: 4, C: 5, G: 6, D: 7, A: 8, E: 9, B: 10, "F#": 11, Gb: 11, "C#": 12, Db: 12 };
const MAJOR: Record<string, number> = { B: 1, "F#": 2, Gb: 2, "C#": 3, Db: 3, "G#": 4, Ab: 4, "D#": 5, Eb: 5, "A#": 6, Bb: 6, F: 7, C: 8, G: 9, D: 10, A: 11, E: 12 };

/** "A", "minor" → "8A": same number or one step either side mixes well. */
export function toKeyCode(key: string, scale: string): string {
  const n = (scale === "minor" ? MINOR : MAJOR)[key];
  return n ? `${n}${scale === "minor" ? "A" : "B"}` : "?";
}
