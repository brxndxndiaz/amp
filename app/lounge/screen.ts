// @ts-nocheck
// Both decks' waveforms, the way amp (and rekordbox, and a CDJ's screen) shows them: each deck zoomed to 8 beats
// around the playhead with its beat grid, and the whole track below with what's been played. Drawn once a frame into
// one canvas that is both the laptop's screen in the room and the strip above the booth controls.
const PAL = {
  a: { low: "#A8431A", mid: "#FF7A3D", high: "#FFE1CF", accent: "#FF7A3D", dim: "#5A3A2C" },
  b: { low: "#233C96", mid: "#4D7CFF", high: "#D6DFFF", accent: "#4D7CFF", dim: "#26315A" },
};
const BG = "#0B0B0E", LINE = "rgba(237,237,234,0.10)", MUTED = "rgba(237,237,234,0.45)", HEAD = "#EDEDEA";
const BEATS = 8;

const norm = (an) => {
  if (!an._max) {
    const top = (x) => { let m = 0; for (let i = 0; i < x.length; i++) if (x[i] > m) m = x[i]; return m || 1; };
    an._max = { low: top(an.low), mid: top(an.mid), high: top(an.high) };
  }
  return an._max;
};
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** The band levels (0..1) over the track seconds [t0, t1), the loudest in that span. */
function levels(an, t0, t1) {
  const mx = norm(an), n = an.low.length;
  let i0 = Math.floor(t0 / an.hop), i1 = Math.max(i0 + 1, Math.floor(t1 / an.hop));
  i0 = Math.max(0, i0); i1 = Math.min(n, i1);
  let l = 0, m = 0, h = 0;
  for (let i = i0; i < i1; i++) { if (an.low[i] > l) l = an.low[i]; if (an.mid[i] > m) m = an.mid[i]; if (an.high[i] > h) h = an.high[i]; }
  return [l / mx.low, m / mx.mid, h / mx.high];
}

/** One deck zoomed: `span` seconds of real time across the width (both decks the same, set by the leading deck). */
function lane(g, d, x0, y0, w, h, span, label) {
  const p = PAL[d.ch];
  g.save(); g.beginPath(); g.rect(x0, y0, w, h); g.clip();
  g.fillStyle = BG; g.fillRect(x0, y0, w, h);
  const mid = x0 + w / 2, cy = y0 + h / 2;
  if (!d.an || !d.buf) {
    g.fillStyle = MUTED; g.font = `600 ${Math.round(h * 0.13)}px ui-monospace, monospace`; g.textAlign = "center";
    g.fillText(d.buf ? "ANALYSING…" : `${label} · NO TRACK`, mid, cy + h * 0.05);
    g.restore(); return;
  }
  const an = d.an, pos = d.heard(), spp = (span * d.rate) / w, dur = d.buf.duration;
  // the drop and breakdown sections, faintly
  for (const [a, b] of an.breaks || []) { const xa = mid + (a - pos) / spp, xb = mid + (b - pos) / spp; if (xb > x0 && xa < x0 + w) { g.fillStyle = "rgba(124,200,255,0.07)"; g.fillRect(xa, y0, xb - xa, h); } }
  const amp = h * 0.46;
  for (let x = 0; x < w; x += 1) {
    const t = pos + (x0 + x - mid) * spp;
    if (t < 0 || t > dur) continue;
    const [l, m, hh] = levels(an, t, t + spp);
    const bar = (v, c) => { const k = Math.min(1, v) * amp; if (k > 0.5) { g.fillStyle = c; g.fillRect(x0 + x, cy - k, 1, k * 2); } };
    bar(l, p.low); bar(m * 0.8, p.mid); bar(hh * 0.45, p.high);
  }
  // the beat grid: every beat, the 1s brighter, with the bar number
  const beat = 60 / an.bpm, k0 = Math.ceil((pos - (w / 2) * spp - an.first) / beat), k1 = Math.floor((pos + (w / 2) * spp - an.first) / beat);
  g.font = `600 ${Math.round(h * 0.1)}px ui-monospace, monospace`; g.textAlign = "left";
  for (let k = k0; k <= k1; k++) {
    const t = an.first + k * beat; if (t < 0) continue;
    const x = mid + (t - pos) / spp, one = (((k - an.downbeat) % 4) + 4) % 4 === 0;
    g.fillStyle = one ? "rgba(237,237,234,0.55)" : "rgba(237,237,234,0.22)"; g.fillRect(Math.round(x), y0, one ? 2 : 1, h);
    if (one) { g.fillStyle = MUTED; g.fillText(String(Math.floor((k - an.downbeat) / 4) + 1), x + 4, y0 + h * 0.13); }
  }
  // drops, as a mark at the foot
  for (const t of an.drops || []) { const x = mid + (t - pos) / spp; if (x > x0 && x < x0 + w) { g.fillStyle = p.accent; g.beginPath(); g.moveTo(x - 6, y0 + h); g.lineTo(x + 6, y0 + h); g.lineTo(x, y0 + h - 10); g.fill(); } }
  g.fillStyle = p.accent; g.font = `700 ${Math.round(h * 0.11)}px ui-monospace, monospace`; g.fillText(label, x0 + 8, y0 + h - 8);
  g.restore();
}

/** The whole track in one strip, played part lit. */
function overview(g, d, x0, y0, w, h) {
  const p = PAL[d.ch];
  g.fillStyle = "#15151A"; g.fillRect(x0, y0, w, h);
  if (!d.an || !d.buf) return;
  const an = d.an, dur = d.buf.duration, pos = d.heard(), played = (pos / dur) * w, cy = y0 + h / 2;
  if (!an._ov || an._ov.width !== Math.round(w)) {
    const c = document.createElement("canvas"); c.width = Math.round(w); c.height = Math.round(h * 2);
    const o = c.getContext("2d");
    for (const [lit, cols] of [[0, [p.dim, p.dim, p.dim]], [1, [p.low, p.mid, p.high]]]) {
      for (let x = 0; x < c.width; x++) {
        const [l, m, hh] = levels(an, (x / c.width) * dur, ((x + 1) / c.width) * dur), half = h / 2 * 0.92, top = lit * h + h / 2;
        [[l, 1], [m, 0.8], [hh, 0.45]].forEach(([v, s], i) => { const k = Math.min(1, v) * half * s; o.fillStyle = cols[i]; o.fillRect(x, top - k, 1, k * 2); });
      }
    }
    an._ov = c;
  }
  g.drawImage(an._ov, 0, 0, an._ov.width, h, x0, y0, w, h);
  g.drawImage(an._ov, 0, h, Math.max(1, played), h, x0, y0, Math.max(1, played), h);
  for (const t of an.drops || []) { g.fillStyle = p.accent; g.fillRect(x0 + (t / dur) * w - 1, y0 + h - 4, 3, 4); }
  g.fillStyle = HEAD; g.fillRect(x0 + played - 1, y0, 2, h);
  void cy;
}

/** A deck's line of text: its letter, the track, BPM and the time left. */
function header(g, d, x0, y0, w, size, right) {
  const p = PAL[d.ch];
  g.font = `700 ${size}px ui-monospace, monospace`; g.textAlign = right ? "right" : "left";
  const left = d.buf ? clock(Math.max(0, d.buf.duration - d.heard())) : "--:--";
  const bpm = d.an ? (d.an.bpm * d.rate).toFixed(1) : "---.-";
  const name = (d.name || "no track").replace(/\.[a-z0-9]+$/i, "");
  const text = right ? `${name.slice(0, 26)}  ${bpm}  -${left}  DECK ${d.ch.toUpperCase()}` : `DECK ${d.ch.toUpperCase()}  -${left}  ${bpm}  ${name.slice(0, 26)}`;
  g.fillStyle = d.playing ? p.accent : MUTED; g.fillText(text, right ? x0 + w : x0, y0);
}

/** `scale` < 1 draws the same screen into a smaller canvas (phones: the laptop is a few dozen pixels across there). */
export function makeScreen(decks, scale = 1) {
  const canvas = document.createElement("canvas"); canvas.width = Math.round(1024 * scale); canvas.height = Math.round(640 * scale);
  const g = canvas.getContext("2d");
  const [A, B] = decks;
  const spanFor = () => {
    const live = decks.filter((d) => d.an && d.playing).sort((x, y) => y.audible() - x.audible())[0] || decks.find((d) => d.an);
    return live ? (BEATS * 60) / (live.an.bpm * live.rate) : 4;
  };
  return {
    canvas,
    /** The laptop: header, both decks zoomed, both overviews. */
    draw() {
      const W = 1024, H = 640, pad = 18;
      g.setTransform(scale, 0, 0, scale, 0, 0);
      g.fillStyle = "#08080A"; g.fillRect(0, 0, W, H);
      header(g, A, pad, 40, W / 2 - pad, 22, false); header(g, B, W / 2, 40, W / 2 - pad, 22, true);
      const span = spanFor();
      lane(g, A, pad, 58, W - pad * 2, 200, span, "A");
      lane(g, B, pad, 264, W - pad * 2, 200, span, "B");
      g.fillStyle = HEAD; g.fillRect(W / 2 - 1, 58, 2, 406);
      g.beginPath(); g.moveTo(W / 2 - 9, 58); g.lineTo(W / 2 + 9, 58); g.lineTo(W / 2, 68); g.fill();
      overview(g, A, pad, 486, W - pad * 2, 60);
      overview(g, B, pad, 556, W - pad * 2, 60);
      g.fillStyle = MUTED; g.font = "600 16px ui-monospace, monospace"; g.textAlign = "right"; g.fillText(`${BEATS} BEATS`, W - pad, 630);
    },
    /** The strip above the booth: both decks zoomed, A over B, fitted to `c`. */
    drawStrip(c) {
      const dpr = Math.min(2, devicePixelRatio || 1), w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
      if (!w || !h) return;
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const s = c.getContext("2d"), span = spanFor();
      lane(s, A, 0, 0, w, h / 2 - 1, span, "A");
      lane(s, B, 0, h / 2 + 1, w, h / 2 - 1, span, "B");
      s.fillStyle = LINE; s.fillRect(0, h / 2 - 1, w, 2);
      s.fillStyle = HEAD; s.fillRect(w / 2 - dpr, 0, 2 * dpr, h);
    },
  };
}
