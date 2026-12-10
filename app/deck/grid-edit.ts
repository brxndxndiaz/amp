/**
 * The beat grid, by hand. When amp's analysis puts the grid or the "1" in the
 * wrong place, fix it as in rekordbox: move it, say where the 1 is, or change the
 * BPM. Every change keeps the beat nearest the playhead where it is, so you fix it
 * by ear and by eye at one spot. The fix is kept with your track.
 */
import { alignToTransients, kickPhase } from "../analysis/grid";
import type { FittedGrid } from "../analysis/types";
import { putAnalysis } from "../library/store";
import { pushAnalysis } from "../library/account";
import { isCrate, type Track } from "../library/track";
import type { Deck, Grid } from "./engine";

export type GridEdit = "left" | "right" | "one" | "slower" | "faster" | "half" | "double" | "reset" | "auto";
type Edited = FittedGrid & { original?: Grid };

export interface GridHost {
  signedIn(): boolean;
  /** The grid changed: redraw and relist. */
  changed(): void;
  note(text: string): void;
}

const mod4 = (n: number) => ((n % 4) + 4) % 4;

/** Apply one edit to the grid of the track on `d`. */
export function editGrid(d: Deck, t: Track, what: GridEdit, fine: boolean, host: GridHost): void {
  if (!d.grid) return;
  const src = t.twin && !t.read ? t.twin : t; // a room copy: the edit goes on your own track
  const a = src.analysis ?? t.analysis;
  const g = d.grid;
  const base = (a?.grid ?? g) as Edited;
  const original = base.original ?? { bpm: g.bpm, first: g.first, downbeat: g.downbeat };
  const apply = (grid: Edited) => applyGrid(d, t, grid, host);

  if (what === "reset") {
    const orig = (a?.grid as Edited | null)?.original;
    if (orig) apply({ ...a!.grid!, ...orig, edited: false, original: undefined });
    return;
  }
  if (what === "auto") {
    // The whole track's transients decide tempo and phase; the 1 stays on the same bar line.
    if (!d.buf || d.partial) { host.note("the whole track is still loading"); return; }
    const buf = d.buf, sr = buf.sampleRate, mono = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) { const x = buf.getChannelData(c); for (let i = 0; i < x.length; i++) mono[i] += x[i] / buf.numberOfChannels; }
    const fit = alignToTransients(mono, sr, g.bpm, g.first);
    const kick = kickPhase(mono, sr, fit.bpm);
    if (kick.clarity >= 3) fit.first = kick.phase;
    // keep the 1 where it was nearest the playhead
    const per = 60 / g.bpm, k = Math.round((d.position() - g.first) / per);
    const oneAt = g.first + (k - mod4(k - g.downbeat)) * per;
    const downbeat = mod4(Math.round((oneAt - fit.first) / (60 / fit.bpm)));
    apply({ ...base, bpm: fit.bpm, first: fit.first, downbeat, edited: true, unsure: false, original });
    host.note(`grid on the transients · ${fit.bpm} BPM`);
    return;
  }

  const period = 60 / g.bpm, pos = d.position();
  const k = Math.round((pos - g.first) / period); // the beat at the playhead
  let bpm = g.bpm, first = g.first, downbeat = g.downbeat;
  const pivot = (newBpm: number, newK: number) => {
    const p2 = 60 / newBpm, at = g.first + k * period; // keep the beat at the playhead where it is
    bpm = newBpm;
    first = at - newK * p2;
    first -= Math.floor(first / p2) * p2;
    // ...and the 1 of its bar where it was.
    const one = g.first + (k - mod4(k - g.downbeat)) * period;
    downbeat = mod4(Math.round((one - first) / p2));
  };
  const step = fine ? 0.001 : 0.01, nudge = fine ? 0.001 : 0.004;
  switch (what) {
    case "left": first -= nudge; break;
    case "right": first += nudge; break;
    case "slower": pivot(Math.round((g.bpm - step) * 1000) / 1000, k); break;
    case "faster": pivot(Math.round((g.bpm + step) * 1000) / 1000, k); break;
    case "half": pivot(g.bpm / 2, Math.round(k / 2)); break;
    case "double": pivot(g.bpm * 2, k * 2); break;
    case "one": {
      // A beat exactly at the playhead, and it is the 1.
      first = pos - Math.floor(pos / period) * period;
      downbeat = mod4(Math.round((pos - first) / period));
      break;
    }
  }
  const p = 60 / bpm;
  if (first < 0) { first += p; downbeat = (downbeat + 3) % 4; }
  if (first >= p) { first -= p; downbeat = (downbeat + 1) % 4; }
  apply({ ...base, bpm: Math.round(bpm * 1000) / 1000, first, downbeat, edited: true, unsure: false, original });
}

function applyGrid(d: Deck, t: Track, grid: Edited, host: GridHost): void {
  d.grid = grid;
  d.onChange();
  for (const x of [t, t.twin].filter(Boolean) as Track[]) {
    if (!x.analysis) continue;
    x.analysis = { ...x.analysis, grid };
    if (x.key && !isCrate(x)) {
      void putAnalysis(x.key, x.analysis);
      if (host.signedIn()) void pushAnalysis(x.key, x.analysis);
    }
  }
  host.changed();
}
