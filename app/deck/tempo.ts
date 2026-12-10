/**
 * Tempo between two decks: where each is in its beat, SYNC, the phase meter, and
 * GLIDE (a tempo transition). Pure functions of the decks; no screen here.
 */
import type { Deck } from "./engine";

/** Where a deck is within its beat, 0..1, and how long its beat lasts in real time. */
export function beatPhase(d: Deck): { phase: number; beats: number; beatSec: number } | null {
  if (!d.buf || !d.grid) return null;
  const beat = 60 / d.grid.bpm;
  const x = (d.position() - d.grid.first) / beat;
  return { phase: x - Math.floor(x), beats: x, beatSec: beat / d.rate };
}

/** The tempo a deck plays at now, BPM (0 without a grid). */
export const tempoOf = (d: Deck) => (d.grid ? d.grid.bpm * (1 + d.pitch / 100) : 0);

/**
 * Half time and double time: a 162 track against an 81 or a 98 against a 196 are
 * in step when every beat of one lands on every other beat of the other. The
 * ratio (1, 2 or ½) of this deck's beats to the other's that's closest to how they play now.
 */
export function beatRatio(me: Deck, them: Deck): number {
  const m = tempoOf(me), t = tempoOf(them);
  if (!m || !t) return 1;
  return [1, 2, 0.5].reduce((best, r) => (Math.abs(Math.log(m / (t * r))) < Math.abs(Math.log(m / (t * best))) ? r : best), 1);
}

/** The other deck's place in the bar, counted in this deck's beats (0..1). */
function theirPhase(b: { beats: number }, r: number): number {
  const x = b.beats * r;
  return x - Math.floor(x);
}

const wrapHalf = (d: number) => (d > 0.5 ? d - 1 : d < -0.5 ? d + 1 : d);

/** How far the other deck's beat is from this deck's, in ms (positive = other is late); null unless both play. */
export function phaseMs(me: Deck, them: Deck): number | null {
  if (!me.playing || !them.playing) return null;
  const a = beatPhase(me), b = beatPhase(them);
  if (!a || !b) return null;
  return wrapHalf(a.phase - theirPhase(b, beatRatio(me, them))) * a.beatSec * 1000;
}

/** Widen a deck's tempo range (±8 → ±16 → WIDE ±50) until `pct` fits, as a DJ would switch it on a CDJ. */
export function fitRange(d: Deck, pct: number): void {
  while (Math.abs(pct) > d.tempoRange && d.tempoRange < 50) d.tempoRange = d.tempoRange === 8 ? 16 : 50;
}

/**
 * SYNC: match this deck's tempo to the other deck, then line its beat up with
 * theirs. Returns why it couldn't, or null when it did.
 */
export function sync(me: Deck, them: Deck): string | null {
  if (!me.grid || !them.grid || !them.buf) return null;
  // Their tempo, or double or half of it (half time / double time): whichever the fader reaches with the least change.
  const theirs = tempoOf(them);
  // Past the fader's range, the range widens; with MASTER TEMPO the key stays put however far it goes.
  const options = [1, 2, 0.5].map((r) => ({ r, pct: ((theirs * r) / me.grid!.bpm - 1) * 100 })).filter((o) => Math.abs(o.pct) <= 50);
  if (!options.length) return `${Math.round(me.grid.bpm)} and ${Math.round(theirs)} BPM are too far apart to sync`;
  const best = options.reduce((a, b) => (Math.abs(b.pct) < Math.abs(a.pct) ? b : a));
  fitRange(me, best.pct);
  me.setPitch(Math.round(best.pct * 100) / 100);
  if (me.playing && them.playing) {
    const a = beatPhase(me)!, b = beatPhase(them)!;
    me.jump(me.position() + wrapHalf(theirPhase(b, best.r) - a.phase) * (60 / me.grid.bpm));
  }
  return null;
}

/** Cycle a deck's tempo range ±8 → ±16 → WIDE ±50 → ±8 (it won't narrow past where the fader is). */
export function nextRange(d: Deck): void {
  const ranges = [8, 16, 50];
  let next = ranges[(ranges.indexOf(d.tempoRange) + 1) % ranges.length];
  while (Math.abs(d.pitch) > next) next = ranges[ranges.indexOf(next) + 1] ?? 50;
  d.tempoRange = next;
}

/**
 * GLIDE, a tempo transition, as DJs move between tracks of different tempos: the
 * incoming track is first played at the outgoing one's tempo (SYNC), then both are
 * moved together, a little at a time, to the incoming track's own tempo (a 123
 * into a 127 passes through 125 on the way). Over GLIDE_BARS bars both decks follow
 * one smooth tempo curve, so they stay in step the whole way; a deck that isn't
 * playing or isn't yours stays where it is.
 */
export const GLIDE_BARS = 4;

export class Glide {
  private run: { me: Deck; them: Deck; from: number; to: number; t0: number; dur: number; follow: boolean; ratio: number; mine: () => boolean; theirsMine: () => boolean } | null = null;
  /** The deck that is gliding, if one is. */
  deck: Deck | null = null;

  get active(): boolean {
    return !!this.run;
  }

  /** Start (or stop) a glide on `me`. Returns what to tell the DJ. */
  toggle(me: Deck, them: Deck, mine: () => boolean, theirsMine: () => boolean, themName: string): string {
    if (!me.grid || !me.buf) return "load a track with a beat grid first";
    if (this.run?.me === me) { this.stop(); return "glide stopped"; }
    const from = tempoOf(me), to = me.grid.bpm;
    if (Math.abs(from - to) < 0.05) return "already at its own tempo";
    const follow = them.playing && !!them.grid && theirsMine() && Math.abs(tempoOf(them) * beatRatio(me, them) - from) < 0.2;
    const avg = (from + to) / 2;
    this.run = { me, them, from, to, t0: performance.now(), dur: ((GLIDE_BARS * 4 * 60) / avg) * 1000, follow, ratio: follow ? beatRatio(me, them) : 1, mine, theirsMine };
    this.deck = me;
    return `gliding ${from.toFixed(1)} → ${to.toFixed(1)} BPM over ${GLIDE_BARS} bars${follow ? `, deck ${themName} with it` : ""}`;
  }

  stop(): void {
    this.run = null;
    this.deck = null;
  }

  /** Every frame: move both decks along the curve. True when it just finished. */
  step(): boolean {
    const g = this.run;
    if (!g) return false;
    if (!g.me.grid) { this.stop(); return true; }
    const x = Math.min(1, (performance.now() - g.t0) / g.dur);
    const s = x * x * (3 - 2 * x);
    const bpm = g.from + (g.to - g.from) * s;
    const pitchFor = (d: Deck, target: number) => {
      const pct = (target / d.grid!.bpm - 1) * 100;
      fitRange(d, pct);
      return Math.round(pct * 1000) / 1000;
    };
    if (g.mine()) g.me.setPitch(pitchFor(g.me, bpm));
    if (g.follow && g.them.playing && g.them.grid && g.theirsMine()) g.them.setPitch(pitchFor(g.them, bpm / g.ratio));
    if (x >= 1) { this.stop(); return true; }
    return false;
  }
}
