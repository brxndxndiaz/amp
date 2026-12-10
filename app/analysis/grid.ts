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
  // How well the detected beats agree with one straight grid of this period.
  const fitFor = (p: number): { origin: number; fit: number } => {
    // the grid's start for this period: the beats it numbers, on average
    let sum = 0, n = 0;
    for (const t of ticks) {
      const k = Math.round((t - origin) / period);
      sum += t - k * p; n++;
    }
    const o = sum / n;
    let hits = 0;
    for (const t of ticks) {
      const k = Math.round((t - o) / p);
      if (Math.abs(t - (o + k * p)) < 0.02) hits++;
    }
    return { origin: o, fit: hits / ticks.length };
  };
  // Music made in a DAW sits on a whole BPM (sometimes a half). The fitted tempo is a
  // hair off that (144.49 for a 144.5 or 144 track), and a hair is enough to drift
  // over a few minutes: take the round tempo whenever it fits the beats as well.
  const exact = fitFor(period);
  let fit = exact.fit;
  for (const round of [Math.round(exactBpm), Math.round(exactBpm * 2) / 2]) {
    if (Math.abs(round - exactBpm) > 0.4) continue;
    const tried = fitFor(60 / round);
    if (tried.fit >= exact.fit - 0.03) { exactBpm = round; period = 60 / round; origin = tried.origin; fit = tried.fit; break; }
  }
  let first = ((origin % period) + period) % period;
  // Beat trackers often hear fast music at half speed (drum & bass at 87, footwork at 80), and half
  // of 174 is still inside the DJ range. Decide the octave from the kick and snare themselves.
  const oct = octave(pcm, sr, exactBpm, first);
  if (oct !== 1) { exactBpm *= oct; period /= oct; }
  const broken = oct === 2 || exactBpm >= 160;
  // Beat trackers sometimes lock onto the off-beat (the hats). In dance music
  // the kick is on the beat, so keep whichever phase has more low end.
  if (lowOnsets(pcm, sr, first + period / 2, period) > lowOnsets(pcm, sr, first, period) * 1.15) {
    first = (first + period / 2) % period;
  }
  // Then line the grid up with the track's own transients (kicks first), tempo and phase together.
  const tight = alignToTransients(pcm, sr, exactBpm, first);
  exactBpm = tight.bpm; period = 60 / exactBpm; first = tight.first;
  // and the grid's beat on the kick, not the hat
  const kick = kickPhase(pcm, sr, exactBpm);
  if (kick.clarity >= 3) first = kick.phase;
  // In broken beats (drum & bass, jungle, footwork) kicks fall between beats as often as on
  // them, so the kick alone can put the grid half a beat out. The backbeat (snare, clap) is on the beat.
  // (Only there: in house the off-beat bass and hats would fool it.)
  if (broken && backbeatOff(pcm, sr, exactBpm, first)) first = (first + period / 2) % period;

  return {
    bpm: Math.round(exactBpm * 100) / 100,
    first,
    downbeat: downbeat(pcm, sr, first, period),
    fit,
    confidence,
    // Only when the beats really don't sit on one grid (live drums, tempo changes): most real tracks fit loosely.
    unsure: fit < 0.55 && confidence < 1.5,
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

/**
 * Is the beat tracker's tempo the track's tempo, or half of it? Beat trackers often hear fast music
 * at half speed (drum & bass at 87, footwork at 80), and half of 174 is still in the DJ range.
 * Count the drum hits (kick and snare: under ~1.5 kHz, so not the hats, which run in eighths and
 * sixteenths in nearly everything) per beat of that tempo, in the parts where the drums play.
 * Hip-hop at 90 has a kick or snare about once a beat; drum & bass heard at 87 has two or more.
 */
export const OCTAVE_HITS = 2;
export function drumHitsPerBeat(pcm: Float32Array, sr: number, bpm: number): number {
  const env = onsets(onePole(pcm, sr, 700, false, 4), sr), rate = sr / Math.round(sr / ONSET_RATE);
  const sorted = Float32Array.from(env).sort(), strong = sorted[Math.floor(sorted.length * 0.995)] || 1;
  // hits: peaks over a third of a strong hit, at least 120 ms apart (a kick's click and body are one hit)
  const hits: number[] = []; const gap = Math.round(0.12 * rate);
  for (let i = 1; i < env.length - 1; i++) if (env[i] > strong / 3 && env[i] >= env[i - 1] && env[i] > env[i + 1] && (!hits.length || i - hits[hits.length - 1] >= gap)) hits.push(i);
  // per bar of the tracker's tempo, and only the busier half of the bars (the drums, not the intro)
  const bar = Math.round((4 * 60 / bpm) * rate), counts: number[] = [];
  for (let b = 0, h = 0; (b + 1) * bar <= env.length; b++) { let c = 0; while (h < hits.length && hits[h] < (b + 1) * bar) { if (hits[h] >= b * bar) c++; h++; } counts.push(c); }
  counts.sort((a, b) => b - a);
  const top = counts.slice(0, Math.max(1, Math.floor(counts.length / 2)));
  return top.reduce((a, b) => a + b, 0) / top.length / 4;
}
export function octave(pcm: Float32Array, sr: number, bpm: number, _first = 0): 1 | 2 {
  if (bpm * 2 > 185) return 1;
  const h = drumHitsPerBeat(pcm, sr, bpm);
  return h >= OCTAVE_HITS ? 2 : 1;
}
/** True when the snares and claps land halfway between the grid's beats instead of on them. */
export function backbeatOff(pcm: Float32Array, sr: number, bpm: number, first: number): boolean {
  const kick = onsets(onePole(pcm, sr, 120, false, 4), sr), snare = onsets(onePole(onePole(pcm, sr, 1200, false, 4), sr, 180, true, 2), sr);
  const rate = sr / Math.round(sr / ONSET_RATE), per = 60 / bpm;
  // a snare hit is a rise in the snare band that isn't a kick's click
  const at = (t: number) => { const c = Math.round(t * rate); let s = 0, k = 0; for (let i = c - 3; i <= c + 3; i++) if (i > 0 && i < snare.length) { s = Math.max(s, snare[i]); k = Math.max(k, kick[i]); } return k > 1.5 ? 0 : s; };
  const kickAt = (t: number) => { const c = Math.round(t * rate); let k = 0; for (let i = c - 3; i <= c + 3; i++) if (i > 0 && i < kick.length) k = Math.max(k, kick[i]); return k; };
  let on = 0, off = 0, kOn = 0, kOff = 0;
  for (let t = first + per; t + per < pcm.length / sr; t += per) { on += at(t); off += at(t + per / 2); kOn += kickAt(t); kOff += kickAt(t + per / 2); }
  // when the kicks clearly sit on the beat (four to the floor), the snare has to say so clearly to move it;
  // when they're spread over beats and half-beats (broken beats), the snare decides
  return kOff > 0.5 * kOn ? off > 1.05 * on : off > 1.5 * on;
}

/** Rises in level every 5 ms, against the band's typical level (linear, so a band's leak from another stays small). */
function onsets(x: Float32Array, sr: number): Float32Array {
  const hop = Math.round(sr / ONSET_RATE), n = Math.floor(x.length / hop), env = new Float32Array(n), e = new Float64Array(n);
  let mean = 0;
  for (let f = 0; f < n; f++) { let v = 0; for (let i = f * hop; i < (f + 1) * hop; i++) v += x[i] * x[i]; e[f] = Math.sqrt(v / hop); mean += e[f] / n; }
  for (let f = 1; f < n; f++) env[f] = Math.min(8, Math.max(0, e[f] - e[f - 1]) / (mean + 1e-9));
  return env;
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

// ---------- the grid on the transients ----------
/**
 * Where notes start: the rise in energy every 5 ms, the low end (kicks) counted
 * twice as much as the rest. Positive changes of log energy, so a quiet intro's
 * kick counts as much as a loud drop's.
 */
export const ONSET_RATE = 200;
/** The envelope, and its exact frames per second (sr / a whole number of samples, so not quite 200). */
export function onsetEnvelope(pcm: Float32Array, sr: number): { env: Float32Array; rate: number } {
  const hop = Math.round(sr / ONSET_RATE);
  const n = Math.floor(pcm.length / hop);
  const env = new Float32Array(n);
  const a = Math.exp((-2 * Math.PI * 150) / sr);
  let y = 0, prevLow = 0, prevAll = 0;
  for (let f = 0; f < n; f++) {
    let low = 0, all = 0;
    for (let i = f * hop, end = i + hop; i < end; i++) {
      const x = pcm[i];
      y = (1 - a) * x + a * y;
      low += y * y; all += x * x;
    }
    const l = Math.log(1e-9 + low), w = Math.log(1e-9 + all);
    env[f] = f ? 2 * Math.max(0, l - prevLow) + Math.max(0, w - prevAll) : 0;
    prevLow = l; prevAll = w;
  }
  return { env, rate: sr / hop };
}

/** How much onset energy sits on a grid's beats. */
function combScore({ env, rate }: { env: Float32Array; rate: number }, bpm: number, first: number): number {
  const per = (60 / bpm) * rate;
  let sum = 0;
  for (let x = first * rate; x < env.length - 1; x += per) {
    const i = Math.floor(x), f = x - i;
    sum += env[i] * (1 - f) + env[i + 1] * f;
  }
  return sum;
}

/**
 * The grid, tightened onto the transients, as a DJ would by ear and eye: try
 * tempos close to the detected one (±0.5%) and every phase of the beat, and keep
 * the one whose beats land on the most onset energy across the whole track. Coarse
 * first (0.01 BPM, 2 ms), then fine (0.001 BPM, 0.25 ms). A whole BPM wins
 * if it does nearly as well (within 3%), since that's how most music is made.
 */
export function alignToTransients(pcm: Float32Array, sr: number, bpm: number, first: number, env = onsetEnvelope(pcm, sr)): { bpm: number; first: number } {
  // a halved or doubled guess (someone pressed ½ or ×2) comes back into the DJ range first
  while (bpm < 78) bpm *= 2;
  while (bpm > 180) bpm /= 2;
  const bestPhase = (b: number, around: number | null, span: number, step: number) => {
    const per = 60 / b;
    let best = { first: around ?? 0, score: -1 };
    const from = around === null ? 0 : around - span, to = around === null ? per : around + span;
    for (let f = from; f < to; f += step) {
      const ff = ((f % per) + per) % per;
      const sc = combScore(env, b, ff);
      if (sc > best.score) best = { first: ff, score: sc };
    }
    return best;
  };
  // Coarse to fine: ±3% around the guess (a beat tracker can be off by a BPM or two), then closer.
  let top = { bpm, ...bestPhase(bpm, null, 0, 0.002) };
  for (let b = bpm * 0.97; b <= bpm * 1.03; b += 0.02) {
    const p = bestPhase(b, null, 0, 0.003);
    if (p.score > top.score) top = { bpm: b, ...p };
  }
  for (let b = top.bpm - 0.03; b <= top.bpm + 0.03; b += 0.004) {
    const p = bestPhase(b, top.first, 0.02, 0.001);
    if (p.score > top.score) top = { bpm: b, ...p };
  }
  for (let b = top.bpm - 0.006; b <= top.bpm + 0.006; b += 0.001) {
    const p = bestPhase(b, top.first, 0.006, 0.00025);
    if (p.score > top.score) top = { bpm: b, ...p };
  }
  // A whole BPM unless the track clearly isn't on one: .5 only when it fits clearly better.
  const whole = Math.round(top.bpm);
  if (Math.abs(whole - top.bpm) <= 0.3) {
    const p = bestPhase(whole, null, 0, 0.0005);
    if (p.score >= top.score * 0.97) return { bpm: whole, first: p.first };
  }
  const half = Math.round(top.bpm * 2) / 2;
  if (half !== whole && Math.abs(half - top.bpm) <= 0.15) {
    const p = bestPhase(half, null, 0, 0.0005);
    if (p.score >= top.score * 0.995) return { bpm: half, first: p.first };
  }
  void first;
  return { bpm: Math.round(top.bpm * 1000) / 1000, first: top.first };
}

// ---------- the kick ----------
// A beat tracker and a comb over all transients line up with whatever is loudest on the beat
// grid, which in a lot of house, afro and cumbia is the off-beat hat or a syncopated bass, half a
// beat away from the kick. DJs line up kicks. So the grid's phase comes from the kick itself:
// the moment a click starts while the sub (below 120 Hz) swells, folded over every beat of the
// track; of the strongest such moments, the one with a kick's body (sub) after it.

function onePole(pcm: Float32Array, sr: number, fc: number, high: boolean, order = 4): Float32Array {
  const a = Math.exp(-2 * Math.PI * fc / sr); let x = Float32Array.from(pcm);
  for (let o = 0; o < order; o++) { let y = 0, prev = 0; const out = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) { y = (1 - a) * x[i] + a * y; out[i] = high ? x[i] - y : y; prev = x[i]; } x = out; }
  return x;
}
function envOf(x: Float32Array, sr: number): { e: Float64Array; hop: number } {
  const hop = Math.round(sr / 1000), e = new Float64Array(Math.floor(x.length / hop));
  for (let k = 0; k < e.length; k++) { let s = 0; for (let i = k * hop; i < (k + 1) * hop; i++) s += x[i] * x[i]; e[k] = Math.sqrt(s / hop); }
  return { e, hop };
}
export function kickPhase(pcm: Float32Array, sr: number, bpm: number): { phase: number; clarity: number } {
  const sub = envOf(onePole(pcm, sr, 120, false), sr), clk = envOf(onePole(pcm, sr, 1500, true, 2), sr);
  const hop = sub.hop, per = 60 / bpm, B = 400, fold = new Float64Array(B);
  const rise = (e: Float64Array, i: number, w: number) => Math.max(0, e[i] - e[Math.max(0, i - w)]);
  for (let i = 8; i < Math.min(sub.e.length, clk.e.length) - 16; i++) {
    // a kick: the sub rises over the next ~15 ms while a click rises at the same moment
    const r = rise(sub.e, Math.min(sub.e.length - 1, i + 15), 15) * rise(clk.e, i + 1, 3);
    if (r <= 0) continue;
    fold[Math.floor((((i * hop) / sr / per) % 1) * B) % B] += r;
  }
  const f2 = Array.from(fold, (_, i) => { let v = 0; for (let k = -3; k <= 3; k++) v += fold[(i + k + B) % B] * (4 - Math.abs(k)); return v; });
  // how much sub (kick body) follows each phase: 5–40 ms after it, folded over the track
  const body = new Float64Array(B), cnt = new Float64Array(B);
  for (let i = 0; i < sub.e.length; i++) { const b = Math.floor((((i * hop) / sr / per) % 1) * B) % B; body[b] += sub.e[i]; cnt[b]++; }
  for (let i = 0; i < B; i++) body[i] /= cnt[i] || 1;
  const after = (b: number) => { const d0 = Math.round(0.005 / per * B), d1 = Math.round(0.04 / per * B); let s = 0; for (let d = d0; d <= d1; d++) s += body[(b + d) % B]; return s / (d1 - d0 + 1); };
  // candidates: the strongest local peaks of the click-and-sub onsets; the kick is the one with a body after it
  const peaks: number[] = [];
  for (let i = 0; i < B; i++) if (f2[i] >= f2[(i + 1) % B] && f2[i] > f2[(i + B - 1) % B]) peaks.push(i);
  peaks.sort((x, y) => f2[y] - f2[x]);
  const top = peaks.slice(0, 3).filter((p) => f2[p] > f2[peaks[0]] * 0.25);
  const best = top.reduce((b, p) => (f2[p] * after(p) > f2[b] * after(b) ? p : b), top[0]);
  const mean = f2.reduce((s, v) => s + v, 0) / B;
  return { phase: ((best + 0.5) / B) * per, clarity: f2[best] / mean };
}
