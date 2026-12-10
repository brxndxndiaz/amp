/**
 * Canvas drawing for the deck: the zoomed 3-band waveform with its beat grid,
 * the whole-track overview, and the jog platter. Canvases hold no text nodes,
 * so nothing on them can be selected or dragged.
 */
import type { AnalysisResult } from "../analysis/types";
import { SECONDS_PER_TURN, type Deck } from "../deck/engine";

export const COLORS = {
  bg: "#111115", grid: "#2E2E38", bar: "#7A7A86", head: "#EDEDEA", muted: "#9A9AA3",
  low: "#A8431A", mid: "#FF7A3D", high: "#FFE1CF", line: "#2E2E36", a: "#FF7A3D",
};

/** INTRO / OUTRO markers (app/analysis/marks.ts). */
const MARK_COLOR = "#7CC8FF";

export function fitCanvas(c: HTMLCanvasElement): { w: number; h: number; dpr: number; g: CanvasRenderingContext2D } {
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return { w, h, dpr, g: c.getContext("2d")! };
}

/** Zoom: beats across the screen, the same for both decks (Mixxx's synchronised zoom). */
export const WAVE_ZOOMS = [4, 8, 16, 32] as const;
/**
 * How the waveform is coloured: 3-BAND (each deck's colours, lows to highs, rekordbox's
 * 3-band), RGB (lows red, mids green, highs blue, mixed per column, as Mixxx and
 * rekordbox's RGB), MONO (one colour, the loudest band's height).
 */
export type WaveStyle = "3band" | "rgb" | "mono";
export interface WaveView { beats: number; style: WaveStyle }

export interface Palette { low: string; mid: string; high: string; accent: string; dim: string; dimHi: string }
export const PALETTES: Record<"a" | "b", Palette> = {
  a: { low: "#A8431A", mid: "#FF7A3D", high: "#FFE1CF", accent: "#FF7A3D", dim: "#5A3A2C", dimHi: "#7A5A4C" },
  b: { low: "#233C96", mid: "#4D7CFF", high: "#D6DFFF", accent: "#4D7CFF", dim: "#26315A", dimHi: "#46517A" },
};

export interface Lane {
  deck: Deck;
  analysis: AnalysisResult | null;
  palette: Palette;
  label: string;
  status: string;
  /** Share of the canvas height. */
  weight: number;
}

/**
 * The zoomed view: one lane per deck, each on its own beat grid, sharing one
 * playhead and one time scale (set by the top lane's tempo), so two decks in
 * step have their kicks on the same vertical line.
 */
export function drawZoom(c: HTMLCanvasElement, lanes: Lane[], view: WaveView = { beats: 8, style: "3band" }): void {
  const { w, h, dpr, g } = fitCanvas(c);
  g.fillStyle = COLORS.bg;
  g.fillRect(0, 0, w, h);
  const mid = Math.round(w / 2);
  const lead = lanes[0].deck;
  const beat = lead.grid ? 60 / lead.grid.bpm : 0.5;
  // Seconds of real time across the screen: 8 beats at the lead deck's tempo. The tempo
  // fader's speed, not the jog's nudge: nudging one deck must not stretch the other's waveform.
  const realSpan = (view.beats * beat) / Math.max(0.5, lead.tempoRate);
  let y = 0;
  lanes.forEach((lane, i) => {
    const lh = Math.round(h * lane.weight);
    drawLane(g, lane, 0, y, w, lh, mid, realSpan, dpr, i === 0, view.style);
    if (i > 0) line(g, 0, y, w, y, COLORS.line, 1 * dpr);
    y += lh;
  });
  g.fillStyle = COLORS.head;
  g.beginPath(); g.moveTo(mid - 6 * dpr, 0); g.lineTo(mid + 6 * dpr, 0); g.lineTo(mid, 7 * dpr); g.fill();
  line(g, mid, 0, mid, h, COLORS.head, 2 * dpr);
}

function drawLane(g: CanvasRenderingContext2D, lane: Lane, x0: number, y0: number, w: number, h: number, mid: number, realSpan: number, dpr: number, top: boolean, style: WaveStyle = "3band"): void {
  const { deck, analysis: a, palette } = lane;
  g.save();
  g.beginPath(); g.rect(x0, y0, w, h); g.clip();
  const tagY = top ? y0 + h - 5 * dpr : y0 + h - 5 * dpr;
  if (!deck.buf) {
    label(g, `${lane.label} · NO TRACK`, w / 4, y0 + h / 2, dpr, COLORS.muted, "center");
    g.restore();
    return;
  }
  const pos = deck.displayPosition();
  // Track seconds per pixel: real time scaled by this deck's own speed.
  const secPerPx = (realSpan * Math.max(0.01, deck.tempoRate)) / w;
  const span = secPerPx * w;
  const cy = y0 + h / 2, amp = (h / 2) * 0.9;

  if (deck.loop) {
    const lx0 = mid + (deck.loop.start - pos) / secPerPx, lx1 = mid + (deck.loop.end - pos) / secPerPx;
    g.fillStyle = "rgba(237,237,234,0.08)";
    g.fillRect(lx0, y0, lx1 - lx0, h);
    line(g, lx0, y0, lx0, y0 + h, palette.accent, 1.5 * dpr);
    line(g, lx1, y0, lx1, y0 + h, palette.accent, 1.5 * dpr);
  }

  if (a) {
    const perSec = a.sampleRate / a.block;
    const { low, mid: md, high } = a.bands;
    const n = low.length;
    for (let x = 0; x < w; x++) {
      const t = pos + (x - mid) * secPerPx;
      if (t < 0 || t > deck.duration) continue;
      let i0 = Math.floor(t * perSec), i1 = Math.floor((t + secPerPx) * perSec);
      if (i1 <= i0) i1 = i0 + 1;
      let l = 0, m = 0, hh = 0;
      for (let i = Math.max(0, i0); i < Math.min(n, i1); i++) {
        if (low[i] > l) l = low[i];
        if (md[i] > m) m = md[i];
        if (high[i] > hh) hh = high[i];
      }
      if (style === "rgb") {
        const top = Math.max(l, m, hh);
        if (top) bar(g, x, cy, (top / 255) * amp, `rgb(${Math.round((l / top) * 255)},${Math.round((m / top) * 255)},${Math.round((hh / top) * 255)})`);
      } else if (style === "mono") bar(g, x, cy, (Math.max(l, m * 0.8, hh * 0.45) / 255) * amp, palette.mid);
      else {
        bar(g, x, cy, (l / 255) * amp, palette.low);
        bar(g, x, cy, (m / 255) * amp * 0.8, palette.mid);
        bar(g, x, cy, (hh / 255) * amp * 0.45, palette.high);
      }
    }
  } else {
    label(g, lane.status || "ANALYSING…", w / 2, cy, dpr, COLORS.muted, "center");
  }

  if (deck.grid) {
    const beat = 60 / deck.grid.bpm;
    const { first, downbeat } = deck.grid;
    const k0 = Math.ceil((pos - span / 2 - first) / beat), k1 = Math.floor((pos + span / 2 - first) / beat);
    for (let k = k0; k <= k1; k++) {
      const t = first + k * beat;
      if (t < 0) continue;
      const x = mid + (t - pos) / secPerPx;
      const isOne = (((k - downbeat) % 4) + 4) % 4 === 0;
      line(g, x, y0 + (top ? 14 * dpr : 0), x, y0 + h, isOne ? "rgba(237,237,234,0.6)" : "rgba(237,237,234,0.35)", (isOne ? 1.5 : 1) * dpr);
      if (top && isOne && x < w - 60 * dpr) label(g, String(Math.floor((k - downbeat) / 4) + 1), x + 3 * dpr, y0 + 11 * dpr, dpr, COLORS.muted, "left");
    }
  }

  const marker = (t: number, color: string, text?: string) => {
    const x = mid + (t - pos) / secPerPx;
    if (x < -10 || x > w + 10) return;
    g.fillStyle = color;
    g.beginPath(); g.moveTo(x - 5 * dpr, y0 + h); g.lineTo(x + 5 * dpr, y0 + h); g.lineTo(x, y0 + h - 7 * dpr); g.fill();
    if (text) label(g, text, x + 6 * dpr, y0 + h - 3 * dpr, dpr, color, "left");
  };
  // INTRO and OUTRO: a band along the foot of the lane between their start and end, with a line at each end.
  const mark = (a: number | null, b: number | null, text: string) => {
    if (a === null && b === null) return;
    const xa = a !== null ? mid + (a - pos) / secPerPx : -1e6, xb = b !== null ? mid + (b - pos) / secPerPx : 1e6;
    if (xb < 0 || xa > w) return;
    const l = Math.max(0, xa), r = Math.min(w, xb);
    g.fillStyle = "rgba(124,200,255,0.08)";
    g.fillRect(l, y0, r - l, h);
    g.fillStyle = MARK_COLOR;
    g.fillRect(l, y0 + h - 3 * dpr, r - l, 3 * dpr);
    for (const x of [xa, xb]) if (x >= 0 && x <= w) line(g, x, y0, x, y0 + h, MARK_COLOR, 1 * dpr);
    if (xa >= -40 * dpr && xa < w - 40 * dpr) label(g, text, Math.max(xa, 0) + 4 * dpr, y0 + (top ? 26 : 12) * dpr, dpr, MARK_COLOR, "left");
  };
  mark(deck.marks.introStart, deck.marks.introEnd, "INTRO");
  mark(deck.marks.outroStart, deck.marks.outroEnd, "OUTRO");
  marker(deck.cue, palette.accent);
  deck.hotCues.forEach((t, i) => t !== null && marker(t, deck.hotMeta[i]?.color ?? "#F2B544", deck.hotMeta[i]?.label?.slice(0, 10) || "ABCDEFGHIJKLMNOP"[i]));
  // The lane's name, on a dark tag so it reads over the waveform.
  g.font = `400 ${10 * dpr}px "JetBrains Mono", monospace`;
  const tw = g.measureText(lane.label).width;
  g.fillStyle = COLORS.bg;
  g.fillRect(6 * dpr, tagY - 11 * dpr, tw + 8 * dpr, 14 * dpr);
  label(g, lane.label, 10 * dpr, tagY, dpr, palette.accent, "left", 10);
  g.restore();
}

/** Whole-track strip, drawn once per track into an offscreen canvas. */
export function overviewImage(a: AnalysisResult, duration: number, w: number, h: number, p: Palette): { dim: HTMLCanvasElement; lit: HTMLCanvasElement } {
  const make = (color: string, colorHi: string) => {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d")!;
    const perSec = a.sampleRate / a.block, n = a.bands.low.length;
    const per = duration / w;
    for (let x = 0; x < w; x++) {
      let l = 0, hi = 0;
      for (let i = Math.floor(x * per * perSec); i < Math.min(n, Math.floor((x + 1) * per * perSec)); i++) {
        l = Math.max(l, a.bands.low[i], a.bands.mid[i]);
        hi = Math.max(hi, a.bands.high[i]);
      }
      bar(g, x, h / 2, (l / 255) * (h / 2) * 0.95, color);
      bar(g, x, h / 2, (hi / 255) * (h / 2) * 0.5, colorHi);
    }
    return c;
  };
  return { dim: make(p.dim, p.dimHi), lit: make(p.mid, p.high) };
}

export function drawOverview(c: HTMLCanvasElement, deck: Deck, img: { dim: HTMLCanvasElement; lit: HTMLCanvasElement } | null, accent: string): void {
  const { w, h, dpr, g } = fitCanvas(c);
  g.fillStyle = "#15151A";
  g.fillRect(0, 0, w, h);
  if (!deck.buf || !deck.duration) return;
  const px = (t: number) => (t / deck.duration) * w;
  if (img) {
    g.drawImage(img.dim, 0, 0, w, h);
    const played = px(deck.displayPosition());
    g.drawImage(img.lit, 0, 0, played * (img.lit.width / w), img.lit.height, 0, 0, played, h);
  }
  if (deck.loop) {
    g.fillStyle = "rgba(237,237,234,0.25)";
    g.fillRect(px(deck.loop.start), 0, Math.max(2, px(deck.loop.end) - px(deck.loop.start)), h);
  }
  // INTRO and OUTRO along the foot of the strip.
  for (const [x, y] of [[deck.marks.introStart, deck.marks.introEnd], [deck.marks.outroStart, deck.marks.outroEnd]] as const) {
    if (x === null && y === null) continue;
    const l = px(x ?? 0), r = px(y ?? deck.duration);
    g.fillStyle = MARK_COLOR;
    g.fillRect(l, h - 3 * dpr, Math.max(2, r - l), 3 * dpr);
  }
  const cx = px(deck.cue);
  g.fillStyle = accent;
  g.beginPath(); g.moveTo(cx - 5 * dpr, 0); g.lineTo(cx + 5 * dpr, 0); g.lineTo(cx, 7 * dpr); g.fill();
  line(g, px(deck.displayPosition()), 0, px(deck.displayPosition()), h, COLORS.head, 2 * dpr);
}

export function drawJog(c: HTMLCanvasElement, deck: Deck, touched: "none" | "top" | "ring", accent: string, mode: "cdj" | "vinyl" = "vinyl", top = 0.75): void {
  const { w, h, dpr, g } = fitCanvas(c);
  const r = Math.min(w, h) / 2 - 2 * dpr, cx = w / 2, cy = h / 2;
  g.clearRect(0, 0, w, h);
  g.fillStyle = "#1C1C22";
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  // CDJ mode: the whole wheel is one control, so any touch lights all of it.
  const ringLit = touched === "ring" || (mode === "cdj" && touched !== "none");
  const topLit = touched === "top" || (mode === "cdj" && touched !== "none");
  g.strokeStyle = ringLit ? accent : COLORS.line;
  g.lineWidth = 2 * dpr;
  g.stroke();
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    const r1 = r * 0.87, r2 = i % 5 === 0 ? r * 0.96 : r * 0.92;
    line(g, cx + Math.sin(a) * r1, cy - Math.cos(a) * r1, cx + Math.sin(a) * r2, cy - Math.cos(a) * r2, "#3A3A44", 2 * dpr);
  }
  const ri = r * top;
  g.fillStyle = topLit ? "#1D1A18" : "#15151A";
  g.beginPath(); g.arc(cx, cy, ri, 0, Math.PI * 2); g.fill();
  g.strokeStyle = topLit ? accent : COLORS.line;
  g.lineWidth = 1 * dpr;
  g.stroke();
  // Position marker: one turn per 1.8 s of track, like a record at 33 1/3.
  const pos = deck.displayPosition();
  const ang = ((pos % SECONDS_PER_TURN) / SECONDS_PER_TURN) * Math.PI * 2;
  line(g, cx + Math.sin(ang) * ri * 0.72, cy - Math.cos(ang) * ri * 0.72, cx + Math.sin(ang) * ri * 0.98, cy - Math.cos(ang) * ri * 0.98, COLORS.head, 4 * dpr);
  const t = deck.buf ? clock(pos) : "--:--";
  g.fillStyle = COLORS.head;
  g.font = `700 ${20 * dpr}px "JetBrains Mono", monospace`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(t, cx, cy - 4 * dpr);
  g.fillStyle = COLORS.muted;
  g.font = `400 ${10 * dpr}px "JetBrains Mono", monospace`;
  g.fillText(deck.playing || !deck.buf ? (mode === "vinyl" ? "VINYL" : "CDJ") : "SEARCH", cx, cy + 18 * dpr);
}

export function clock(s: number): string {
  const m = Math.floor(s / 60), sec = Math.floor(s % 60);
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function bar(g: CanvasRenderingContext2D, x: number, cy: number, half: number, color: string) {
  if (half < 0.5) return;
  g.fillStyle = color;
  g.fillRect(x, cy - half, 1, half * 2);
}

function line(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, width: number) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.lineCap = "butt";
  g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
}

function label(g: CanvasRenderingContext2D, text: string, x: number, y: number, dpr: number, color: string, align: CanvasTextAlign, size = 9) {
  g.fillStyle = color;
  g.font = `400 ${size * dpr}px "JetBrains Mono", monospace`;
  g.textAlign = align;
  g.textBaseline = "alphabetic";
  g.fillText(text, x, y);
}

/** A mixer knob: -1..1 shown as -135°..+135°. */
export function drawKnob(c: HTMLCanvasElement, value: number, color: string, fromMin = false): void {
  const { w, h, dpr, g } = fitCanvas(c);
  g.clearRect(0, 0, w, h);
  const r = Math.min(w, h) / 2 - 2 * dpr, cx = w / 2, cy = h / 2;
  g.fillStyle = "#1C1C22";
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  g.strokeStyle = COLORS.line; g.lineWidth = 2 * dpr; g.stroke();
  const start = -Math.PI / 2 - (3 * Math.PI) / 4, ang = -Math.PI / 2 + value * (3 * Math.PI) / 4;
  g.strokeStyle = "#2A2A32"; g.lineWidth = 3 * dpr;
  g.beginPath(); g.arc(cx, cy, r - 5 * dpr, start, start + (3 * Math.PI) / 2); g.stroke();
  // Centre knobs (EQ, filter, mix) light from the middle; volume knobs from the bottom.
  const from = fromMin ? start : -Math.PI / 2;
  const lit = fromMin ? value > -0.99 : Math.abs(value) > 0.01;
  if (lit) {
    g.strokeStyle = color;
    g.beginPath(); g.arc(cx, cy, r - 5 * dpr, Math.min(from, ang), Math.max(from, ang)); g.stroke();
  }
  line(g, cx, cy, cx + Math.cos(ang) * (r - 6 * dpr), cy + Math.sin(ang) * (r - 6 * dpr), lit ? color : COLORS.head, 3 * dpr);
}

/** A 12-segment level meter, bottom up. */
export function drawMeter(c: HTMLCanvasElement, level: number, color: string): void {
  const { w, h, dpr, g } = fitCanvas(c);
  g.clearRect(0, 0, w, h);
  const n = 12, gap = 3 * dpr, seg = (h - gap * (n - 1)) / n;
  const lit = Math.round(Math.sqrt(level) * n);
  for (let i = 0; i < n; i++) {
    g.fillStyle = i < lit ? (i >= n - 1 ? "#F2B544" : color) : "#2A2A32";
    g.fillRect(0, h - (i + 1) * seg - i * gap, w, seg);
  }
}
