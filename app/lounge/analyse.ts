// @ts-nocheck
// The lounge's own reading of a track, for what the room does with it: bands, the bars' intensity, kicks,
// breakdowns, drops and the moments the energy comes back. amp's beat grid is handed in, so the DJ and the
// crowd move on the same beat the decks play to. (From the lounge prototype.)
const WORKER = `
onmessage = (e) => {
  const { low, mid, high, k, sr } = e.data, hop = 128, n = Math.floor(low.length / hop);
  const env = (x) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) { let s = 0; for (let j = i * hop; j < i * hop + hop; j++) s += x[j] * x[j]; o[i] = Math.sqrt(s / hop); } return o; };
  const L = env(low), M = env(mid), H = env(high);
  const norm = (a) => { const s = Float32Array.from(a).sort(); const top = s[Math.floor(s.length * 0.98)] || 1; for (let i = 0; i < a.length; i++) a[i] = Math.min(1, a[i] / top); return a; };
  norm(L); norm(M); norm(H);
  const on = new Float32Array(n);
  for (let i = 1; i < n; i++) on[i] = 2 * Math.max(0, Math.log1p(40 * L[i]) - Math.log1p(40 * L[i - 1])) + Math.max(0, Math.log1p(40 * (M[i] + H[i])) - Math.log1p(40 * (M[i - 1] + H[i - 1])));
  const fps = sr / hop;
  const score = (bpm) => { const P = (60 / bpm) * fps; let best = 0, ph = 0; for (let p = 0; p < P; p += 0.5) { let s = 0; for (let t = p; t < n; t += P) s += on[Math.round(t)] || 0; if (s > best) { best = s; ph = p; } } return { s: best / (n / P), ph }; };
  const given = e.data.grid;
  let top = { bpm: 120, s: 0, ph: 0 };
  if (!given) {
  for (let b = 78; b <= 180; b += 0.05) { const r = score(b); if (r.s > top.s) top = { bpm: b, ...r }; }
  for (let b = top.bpm - 0.06; b <= top.bpm + 0.06; b += 0.005) { const r = score(b); if (r.s > top.s) top = { bpm: b, ...r }; }
  }
  let bpm = given ? given.bpm : top.bpm;
  if (!given) { const whole = Math.round(bpm); if (Math.abs(bpm - whole) < 0.05 && score(whole).s >= 0.97 * top.s) bpm = whole; }
  // Fast music heard at half speed (drum & bass at 87, footwork at 80): count kick and snare hits per beat
  // (the low and mid bands, not the hats) in the busier half of the bars; two or more a beat means double.
  if (!given && bpm * 2 <= 185) {
    const hopS = Math.round(sr / 200), m5 = Math.floor(low.length / hopS), e5 = new Float64Array(m5); let mean = 0;
    for (let f = 0; f < m5; f++) { let v = 0; for (let j = f * hopS; j < (f + 1) * hopS; j++) { const y = low[j] + mid[j]; v += y * y; } e5[f] = Math.sqrt(v / hopS); mean += e5[f] / m5; }
    const fl = new Float32Array(m5); for (let f = 1; f < m5; f++) fl[f] = Math.min(8, Math.max(0, e5[f] - e5[f - 1]) / (mean + 1e-9));
    const strong = Float32Array.from(fl).sort()[Math.floor(m5 * 0.995)] || 1, hits = [];
    for (let f = 1; f < m5 - 1; f++) if (fl[f] > strong / 3 && fl[f] >= fl[f - 1] && fl[f] > fl[f + 1] && (!hits.length || f - hits[hits.length - 1] >= 24)) hits.push(f);
    const barF = Math.round((240 / bpm) * 200), counts = [];
    for (let b0 = 0, h = 0; (b0 + 1) * barF <= m5; b0++) { let c = 0; while (h < hits.length && hits[h] < (b0 + 1) * barF) { if (hits[h] >= b0 * barF) c++; h++; } counts.push(c); }
    counts.sort((x, y) => y - x); const topC = counts.slice(0, Math.max(1, Math.floor(counts.length / 2)));
    if (topC.reduce((x, y) => x + y, 0) / topC.length / 4 >= 2) bpm *= 2;
  }
  const r = given ? null : score(bpm);
  let first;
  if (given) first = given.first;
  else {
    const beatS = 60 / bpm, guess = r.ph / fps, spm = Math.round(sr / 1000), bins = Math.round(beatS * 1000), acc = new Float64Array(bins);
    for (let k = 0; ; k++) {
      const t0 = guess + (k - 0.5) * beatS; if ((t0 + beatS) * sr >= low.length) break; if (t0 < 0) continue;
      for (let j = 0; j < bins; j++) { const i = Math.round((t0 + j / 1000) * sr); let v = 0; for (let q = i; q < i + spm; q++) { const y = Math.abs(low[q]); if (y > v) v = y; } acc[j] += v; }
    }
    let best = 0, at = 0; for (let j = 4; j < bins; j++) { const rise = acc[j] - acc[j - 4]; if (rise > best) { best = rise; at = j; } }
    let lo = Infinity; for (let j = Math.max(0, at - 60); j < at; j++) lo = Math.min(lo, acc[j]);
    const top = acc[Math.min(bins - 1, at + 10)]; let st = at; while (st > 0 && acc[st] > lo + 0.15 * (top - lo)) st--;
    first = guess - beatS / 2 + st / 1000;
  }
  const beatSec = 60 / bpm; first -= Math.floor(first / beatSec) * beatSec;
  const beats = Math.floor((n / fps - first) / beatSec);
  const lowAt = (t) => L[Math.round(t * fps)] || 0;
  const perBeat = []; for (let k = 0; k < beats; k++) { let v = 0; for (let j = 0; j < 8; j++) v += lowAt(first + (k + j / 8) * beatSec); perBeat.push(v / 8); }
  let downbeat = 0, bestC = -1;
  for (let k = 0; k < 4; k++) { let c = 0, prev = null; for (let s = k; s + 4 <= beats; s += 4) { const m = (perBeat[s] + perBeat[s + 1] + perBeat[s + 2] + perBeat[s + 3]) / 4; if (prev !== null) c += Math.abs(m - prev); prev = m; } if (c > bestC) { bestC = c; downbeat = k; } }
  if (given) { const shift = Math.round((given.first - first) / beatSec); downbeat = (((given.downbeat + shift) % 4) + 4) % 4; }
  const barLow = []; for (let s = downbeat; s + 4 <= beats; s += 4) barLow.push({ t: first + s * beatSec, v: (perBeat[s] + perBeat[s + 1] + perBeat[s + 2] + perBeat[s + 3]) / 4 });
  const sorted = barLow.map((x) => x.v).sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)] || 0, p90 = sorted[Math.floor(sorted.length * 0.9)] || 0;
  const breaks = []; let run = 0;
  barLow.forEach((x, i) => { if (x.v < 0.45 * med) { run++; return; } if (run >= 2) breaks.push([barLow[i - run].t, x.t]); run = 0; });
  const mean = (i, j) => { let v = 0, n2 = 0; for (let k = Math.max(0, i); k < Math.min(barLow.length, j); k++) { v += barLow[k].v; n2++; } return n2 ? v / n2 : 0; };
  const drops = [];
  for (let i = 4; i < barLow.length - 2; i++) {
    const before = mean(i - 4, i), after = mean(i, i + 4);
    if (after > 1.6 * before && after > 0.8 * p90 && (!drops.length || barLow[i].t - drops[drops.length - 1] > 16 * 4 * beatSec)) {
      let j = i; while (j < i + 3 && barLow[j].v < 0.8 * after) j++;
      drops.push(barLow[j].t);
    }
  }
  // ---- per bar: how much is going on. Loudness (short-term LUFS over 3 s, K-weighted, mono), bass, punch (onsets) ----
  const ms = new Float64Array(n); for (let i = 0; i < n; i++) { let q = 0; for (let j = i * hop; j < i * hop + hop; j++) q += k[j] * k[j]; ms[i] = q / hop; }
  const msCum = new Float64Array(n + 1); for (let i = 0; i < n; i++) msCum[i + 1] = msCum[i] + ms[i];
  const onCum = new Float64Array(n + 1); for (let i = 0; i < n; i++) onCum[i + 1] = onCum[i] + on[i];
  const bar = { t: [], lufs: [], low: [], punch: [] };
  for (const x of barLow) {
    const c = x.t + 2 * beatSec, i0 = Math.max(0, Math.round((c - 1.5) * fps)), i1 = Math.min(n, Math.round((c + 1.5) * fps));
    const j0 = Math.max(0, Math.round(x.t * fps)), j1 = Math.min(n, Math.round((x.t + 4 * beatSec) * fps));
    bar.t.push(x.t); bar.low.push(x.v);
    bar.lufs.push(i1 > i0 ? -0.691 + 10 * Math.log10((msCum[i1] - msCum[i0]) / (i1 - i0) + 1e-12) : -70);
    bar.punch.push(j1 > j0 ? (onCum[j1] - onCum[j0]) / (j1 - j0) : 0);
  }
  // intensity 0–1: loudness against the track's loud parts (0 at 8 LU under, on a curve), how present the kick is, punch
  const pct = (a, q) => { const o = [...a].sort((x, y) => x - y); return o[Math.floor((o.length - 1) * q)] || 0; };
  bar.kick = bar.low.map((v) => Math.min(1, v / (p90 || 1)));
  const loudRef = pct(bar.lufs, 0.9), punchRef = pct(bar.punch, 0.9) || 1;
  bar.I = bar.t.map((_, i) => { const la = Math.max(0, 1 - Math.max(0, loudRef - bar.lufs[i]) / 8); return Math.min(1, 0.55 * la * la + 0.3 * bar.kick[i] + 0.15 * Math.min(1, bar.punch[i] / punchRef)); });
  // drops, confirmed: the bass jump has to come with the track going from quiet to its loudest part
  const meanI = (i, j) => { let v = 0, c = 0; for (let q = Math.max(0, i); q < Math.min(bar.I.length, j); q++) { v += bar.I[q]; c++; } return c ? v / c : 0; };
  const barOf = (t) => Math.max(0, Math.min(bar.t.length - 1, Math.round((t - bar.t[0]) / (4 * beatSec))));
  const confirmed = drops.filter((t) => { const i = barOf(t); return meanI(i, i + 4) >= 0.65 && meanI(i, i + 4) - meanI(i - 4, i) >= 0.3; });
  // and drops the bass detector missed: the bar where it jumps from quiet to the track's loudest
  const returns = [];
  for (let i = 4; i < bar.I.length - 3; i++) {
    const before = meanI(i - 4, i), after = meanI(i, i + 4), jump = bar.I[i] - bar.I[i - 1];
    if (before > 0.4 || jump < 0.35) continue;
    const near = (list) => list.some((t) => Math.abs(t - bar.t[i]) < 16 * beatSec);
    if (after >= 0.78 && !near(confirmed)) confirmed.push(bar.t[i]);
    else if (after >= 0.6 && !near(confirmed) && !near(returns)) returns.push(bar.t[i]); // the energy comes back, not a drop
  }
  confirmed.sort((a, b) => a - b);
  postMessage({ low: L, mid: M, high: H, hop: 1 / fps, bpm: Math.round(bpm * 1000) / 1000, first, downbeat, breaks, drops: confirmed, returns, rawDrops: drops, bar });
};`;
let worker = null;
const makeWorker = () => (worker ??= new Worker(URL.createObjectURL(new Blob([WORKER], { type: "text/javascript" }))));
let jobs = Promise.resolve();

export async function analyse(buf, grid) {
  const sr = 11025, len = Math.ceil(buf.duration * sr);
  const oc = new OfflineAudioContext(4, len, sr), src = oc.createBufferSource(); src.buffer = buf;
  const m = oc.createChannelMerger(4);
  const f = (type, fq, ch, q = 0.7) => { const b = oc.createBiquadFilter(); b.type = type; b.frequency.value = fq; b.Q.value = q; src.connect(b).connect(m, 0, ch); };
  f("lowpass", 140, 0); f("bandpass", 900, 1, 0.5); f("highpass", 4000, 2);
  // K-weighting (BS.1770: a high shelf of +4 dB from ~1.7 kHz and a high-pass at 38 Hz) for loudness in LUFS
  { const sh = oc.createBiquadFilter(); sh.type = "highshelf"; sh.frequency.value = 1681; sh.gain.value = 4; const hp = oc.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 38; hp.Q.value = 0.5; src.connect(sh).connect(hp).connect(m, 0, 3); }
  m.connect(oc.destination); src.start();
  const r = await oc.startRendering();
  return new Promise((res) => { jobs = jobs.then(() => new Promise((done) => { makeWorker(); worker.onmessage = (e) => { res(e.data); done(); }; worker.postMessage({ low: r.getChannelData(0), mid: r.getChannelData(1), high: r.getChannelData(2), k: r.getChannelData(3), sr, grid: grid ? { bpm: grid.bpm, first: grid.first, downbeat: grid.downbeat } : null }); })); });
}


/** What the room hears from one deck right now. */
export function sense(d) {
  if (!d.an || !d.playing) return null;
  const t = d.heard(), a = d.an, i = Math.floor(t / a.hop), g = d.grid(t);
  let sinceDrop = 1e9, toDrop = 1e9; for (const x of a.drops) { if (t >= x) sinceDrop = Math.min(sinceDrop, t - x); else toDrop = Math.min(toDrop, x - t); }
  let sinceReturn = 1e9; for (const x of a.returns || []) if (t >= x) sinceReturn = Math.min(sinceReturn, t - x);
  // intensity, eased between bar centres so it never steps
  const B = a.bar, barLen = (4 * 60) / a.bpm, fb = (t - B.t[0]) / barLen - 0.5, b0 = Math.max(0, Math.min(B.I.length - 1, Math.floor(fb))), b1 = Math.min(B.I.length - 1, b0 + 1), fr = Math.max(0, Math.min(1, fb - b0));
  // ...except across a drop or a return: there it steps, on the beat it lands, as the music does
  const edgeT = B.t[0] + (b0 + 1) * barLen, edge = [...a.drops, ...(a.returns || [])].some((x) => Math.abs(x - edgeT) < barLen * 0.6);
  const I = !B.I.length ? 0 : edge ? (t < edgeT ? B.I[b0] : B.I[b1]) : B.I[b0] * (1 - fr) + B.I[b1] * fr, kickBar = B.kick.length ? B.kick[Math.max(0, Math.min(B.kick.length - 1, Math.floor((t - B.t[0]) / barLen)))] : 0;
  const br = a.breaks.find(([x, y]) => t >= x && t < y);
  return { d, w: d.audible(), low: a.low[i] || 0, mid: a.mid[i] || 0, high: a.high[i] || 0, ...g, brk: !!br, brkP: br ? (t - br[0]) / (br[1] - br[0]) : 0, sinceDrop, toDrop, sinceReturn, I, kickBar, beatSec: 60 / a.bpm / d.rate };
}
