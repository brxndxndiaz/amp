/**
 * Every effect in amp, plugged into the mixer:
 *
 *   channel: EQ → filter → Smart CFX → PAD FX → CUE, fader → crossfader → BEAT FX (when it's on this channel)
 *   master:  crossfader + sampler → BEAT FX (when it's on the master) → out
 *
 * BEAT FX comes after the fader and crossfader, so pulling either lets an echo or
 * reverb ring out. Its CUE plays it in the headphones (fed before the fader while
 * it's not ON), so a DJ can try it on the next track.
 *
 * BEAT FX follows the beat of the deck it's on; on the master, the deck that's
 * loudest on air. Its state, each channel's CFX, held PAD FX and the sampler's
 * sounds and hits are part of the shared mixer in a room (app/room/session.ts):
 * both DJs and every listener hear them, on the same beat.
 */
import { FxSlot, FxUnit, type FxClock } from "./unit";
import { ColorFx, type CfxType } from "./cfx";
import { Sampler, SLOTS } from "./sampler";
import { EFFECTS, info, loadWorklets, type FxType } from "./effects";
import { beatPhase } from "../deck/tempo";
import type { Deck } from "../deck/engine";
import type { Ch, Mixer } from "../mix/mixer";
import type { PadFxPreset } from "../deck/pads";

export type FxTarget = Ch | "master";

/** One effect in a BEAT FX chain: which, and its beat fraction (or semitones). */
export interface ChainFx { type: FxType; beats: number }
/** A saved chain: its name and up to three effects, the first being BEAT FX's own. */
export interface FxPreset { name: string; fx: ChainFx[] }
/** Up to three effects in series on BEAT FX, as Mixxx's effect chains. */
export const CHAIN_MAX = 3;
const PRESETS_KEY = "amp.fxchains";

/** Effects as the room shares them. */
export interface FxSnap {
  /** `chain`: the effects after the first, in series (one LEVEL knob and one ON for all of them). */
  beat: { type: FxType; beats: number; level: number; on: boolean; target: FxTarget; chain?: ChainFx[] };
  cfx: Record<Ch, CfxType>;
  /** PAD FX held on each channel, and since when. */
  pad: Record<Ch, (PadFxPreset & { at: number }) | null>;
  smp: {
    vol: number;
    /** Each slot's sound in the room's crate. */
    slots: ({ name: string; ref: string } | null)[];
    /** The last few pads fired (server time, ms), so every phone plays each once. */
    hits: { i: number; at: number; stop?: boolean }[];
  };
}

const CHS: Ch[] = ["a", "b"];

export class FxRack {
  readonly beat: FxUnit;
  /** BEAT FX's chain: the second and third effects, after the first, each on its own insert point. */
  readonly links: FxUnit[];
  /** Which of the links are in use. */
  linked = $state<boolean[]>([false, false]);
  /** Saved chains (on this device). */
  presets = $state<FxPreset[]>([]);
  readonly pad: Record<Ch, FxUnit>;
  readonly cfx: Record<Ch, ColorFx>;
  readonly sampler: Sampler;
  /** Bumped when anything here changes: the views and the room read it again. */
  v = $state(0);
  beatTarget = $state<FxTarget>("master");
  /** The PAD FX held now on each channel (which pad, to light it). */
  held = $state<Record<Ch, { mode: "padfx1" | "padfx2"; i: number; preset: PadFxPreset; at: number } | null>>({ a: null, b: null });
  /** Recent sampler hits, newest last (for the room). */
  hits: { i: number; at: number; stop?: boolean }[] = [];
  private slots: Record<FxTarget, FxSlot>;
  /** Each target's insert points for the chain's second and third effects. */
  private linkSlots: Record<FxTarget, FxSlot[]>;
  private padSlots: Record<Ch, FxSlot>;

  constructor(private ctx: AudioContext, private mixer: Mixer, private decks: Record<Ch, Deck>) {
    void loadWorklets(ctx); // ROLL, exact to the sample
    const deckClock = (ch: Ch): FxClock => () => this.clockOf(this.decks[ch]);
    this.slots = { a: new FxSlot(ctx), b: new FxSlot(ctx), master: new FxSlot(ctx) };
    this.padSlots = { a: new FxSlot(ctx), b: new FxSlot(ctx) };
    this.cfx = { a: new ColorFx(ctx, deckClock("a")), b: new ColorFx(ctx, deckClock("b")) };
    this.pad = { a: new FxUnit(ctx, deckClock("a")), b: new FxUnit(ctx, deckClock("b")) };
    this.beat = new FxUnit(ctx, () => this.beatClock(), "echo");
    this.links = [new FxUnit(ctx, () => this.beatClock(), "reso"), new FxUnit(ctx, () => this.beatClock(), "autopan")];
    const two = () => [new FxSlot(ctx), new FxSlot(ctx)];
    this.linkSlots = { a: two(), b: two(), master: two() };
    try { const p = JSON.parse(localStorage.getItem(PRESETS_KEY) ?? "[]"); if (Array.isArray(p)) this.presets = p.map(cleanPreset).filter((x): x is FxPreset => !!x).slice(0, 24); } catch { /* storage off */ }
    this.sampler = new Sampler(ctx);
    this.sampler.onEnd = () => this.changed();
    for (const ch of CHS) {
      this.pad[ch].mount(this.padSlots[ch]);
      mixer.insert(ch, [this.cfx[ch], this.padSlots[ch]]);
      mixer.insertPost(ch, [this.slots[ch], ...this.linkSlots[ch]]);
      this.slots[ch].pre = mixer.preFader(ch);
      this.slots[ch].cue = mixer.cueIn;
      this.cfx[ch].setKnob(mixer.state[ch].filter);
    }
    this.sampler.output.connect(mixer.masterIn);
    mixer.insertMaster([this.slots.master, ...this.linkSlots.master]);
    this.slots.master.pre = this.slots.master.input;
    this.slots.master.cue = mixer.cueIn;
    this.beat.mount(this.slots.master);
    this.links.forEach((u, k) => u.mount(this.linkSlots.master[k]));
    mixer.onChannel = (ch, s) => this.cfx[ch].setKnob(s.filter);
  }

  changed(): void {
    this.v++;
  }

  /** The beat of a deck, as an effect follows it. Null without a grid. */
  private clockOf(d: Deck): ReturnType<FxClock> {
    const b = beatPhase(d);
    if (!b || !isFinite(b.beatSec) || b.beatSec <= 0) return null;
    return { beatSec: b.beatSec, nextBeat: this.ctx.currentTime + (1 - b.phase) * b.beatSec };
  }

  /** The deck BEAT FX follows: its own channel's, or on the master the loudest deck on air (else any playing). */
  masterDeck(): Deck | null {
    if (this.beatTarget !== "master") return this.decks[this.beatTarget];
    const playing = CHS.filter((ch) => this.decks[ch].playing && this.decks[ch].grid);
    const heard = playing.filter((ch) => this.mixer.audible(ch) > 0.01);
    const pick = (heard.length ? heard : playing).sort((x, y) => this.mixer.audible(y) - this.mixer.audible(x))[0];
    return pick ? this.decks[pick] : CHS.map((ch) => this.decks[ch]).find((d) => d.grid) ?? null;
  }

  private beatClock(): ReturnType<FxClock> {
    const d = this.masterDeck();
    return d ? this.clockOf(d) : null;
  }

  /** The tempo BEAT FX is timed to, BPM (for the display). */
  bpm(): number {
    const d = this.masterDeck();
    return d?.grid ? d.grid.bpm * d.rate : 0;
  }

  // ---------- BEAT FX ----------

  selectBeat(type: FxType): void { this.beat.select(type); this.changed(); }

  /** BEAT FX SELECT: the next (or previous) effect. */
  stepEffect(dir: -1 | 1): void {
    const i = EFFECTS.findIndex((e) => e.type === this.beat.type);
    this.selectBeat(EFFECTS[(i + dir + EFFECTS.length) % EFFECTS.length].type);
  }

  stepBeats(dir: -1 | 1): void { this.beat.stepBeats(dir); this.changed(); }
  setBeats(b: number): void { this.beat.setBeats(b); this.changed(); }
  /** LEVEL/DEPTH: one knob for the whole chain. */
  setLevel(v: number): void { this.beat.setLevel(v); for (const u of this.links) u.setLevel(v); this.changed(); }
  /** ON: the whole chain. */
  setOn(on: boolean): void { this.beat.setOn(on); this.links.forEach((u, k) => u.setOn(on && this.linked[k])); this.changed(); }

  // ---------- the chain ----------

  /** The chain as it plays: BEAT FX's effect, then the links in use. */
  chain(): ChainFx[] {
    return [{ type: this.beat.type, beats: this.beat.beats }, ...this.links.flatMap((u, k) => (this.linked[k] ? [{ type: u.type, beats: u.beats }] : []))];
  }

  /** Put an effect in the chain's second or third place (null: take it out). */
  setLink(k: number, type: FxType | null): void {
    const u = this.links[k];
    if (!u) return;
    if (type) {
      u.select(type);
      // a new effect in the chain starts at its own beat fraction, not the one the place last had
      if (!this.linked[k]) u.setBeats(info(type).start);
    }
    this.linked[k] = !!type;
    u.setLevel(this.beat.level);
    u.setOn(!!type && this.beat.on);
    this.changed();
  }

  linkBeats(k: number, dir: -1 | 1): void { this.links[k]?.stepBeats(dir); this.changed(); }

  /** A whole chain at once (a preset, or the room's). */
  setChain(fx: ChainFx[]): void {
    const [first, ...rest] = fx.filter((f) => EFFECTS.some((e) => e.type === f.type)).slice(0, CHAIN_MAX);
    if (!first) return;
    if (first.type !== this.beat.type) this.beat.select(first.type);
    if (info(first.type).beats.includes(first.beats) && first.beats !== this.beat.beats) this.beat.setBeats(first.beats);
    this.links.forEach((u, k) => {
      const f = rest[k];
      if (f && f.type !== u.type) u.select(f.type);
      if (f && info(f.type).beats.includes(f.beats) && f.beats !== u.beats) u.setBeats(f.beats);
      if (!!f !== this.linked[k] || (f && u.on !== this.beat.on)) { this.linked[k] = !!f; u.setLevel(this.beat.level); u.setOn(!!f && this.beat.on); }
    });
    this.changed();
  }

  /** Save the chain as it is now, under a name (the same name: replaced). */
  savePreset(name: string): void {
    const n = name.trim().slice(0, 24) || this.chain().map((f) => info(f.type).name).join(" + ");
    this.presets = [...this.presets.filter((p) => p.name !== n), { name: n, fx: this.chain() }].slice(-24);
    this.keepPresets();
  }

  deletePreset(name: string): void {
    this.presets = this.presets.filter((p) => p.name !== name);
    this.keepPresets();
  }

  private keepPresets(): void {
    try { localStorage.setItem(PRESETS_KEY, JSON.stringify(this.presets)); } catch { /* storage off: this session only */ }
    this.changed();
  }
  /** BEAT FX CUE: the effect in your headphones (yours only: not shared in a room). */
  setCue(cue: boolean): void { this.beat.setCue(cue); this.changed(); }

  /** CH SELECT: deck A's channel, deck B's, or the master. */
  setTarget(t: FxTarget): void {
    this.beatTarget = t;
    this.beat.mount(this.slots[t]);
    this.links.forEach((u, k) => u.mount(this.linkSlots[t][k]));
    this.changed();
  }

  // ---------- Smart CFX ----------

  setCfx(ch: Ch, t: CfxType): void {
    this.cfx[ch].setType(t);
    this.changed();
  }

  // ---------- PAD FX ----------

  /** A PAD FX pad pressed (held) or let go, on a deck's channel. */
  padFx(ch: Ch, hold: { mode: "padfx1" | "padfx2"; i: number; preset: PadFxPreset } | null, at = Date.now()): void {
    const u = this.pad[ch];
    if (!hold) {
      u.setOn(false);
      this.held[ch] = null;
    } else {
      if (u.on) u.setOn(false); // another pad while one is held: the new one takes over
      u.select(hold.preset.type);
      u.setBeats(hold.preset.beats);
      u.setLevel(hold.preset.level);
      u.setOn(true);
      this.held[ch] = { ...hold, at };
    }
    this.changed();
  }

  // ---------- sampler ----------

  /** A sampler pad: play (from the start) or, with SHIFT, stop. `at` is server time (ms), for the room. */
  hit(i: number, stop: boolean, at: number): void {
    if (stop) this.sampler.stop(i);
    else if (!this.sampler.play(i)) return;
    this.hits.push({ i, at, ...(stop ? { stop: true } : {}) });
    if (this.hits.length > 8) this.hits.shift();
    this.changed();
  }

  setSamplerVolume(v: number): void { this.sampler.setVolume(v); this.changed(); }

  /** Every frame: effects follow the tempo. */
  tick(): void {
    this.beat.tick();
    for (const u of this.links) u.tick();
    for (const ch of CHS) { this.pad[ch].tick(); this.cfx[ch].tick(); }
  }

  // ---------- the room ----------

  snapshot(): FxSnap {
    const b = this.beat;
    return {
      beat: { type: b.type, beats: b.beats, level: Math.round(b.level * 1000) / 1000, on: b.on, target: this.beatTarget, chain: this.chain().slice(1) },
      cfx: { a: this.cfx.a.type, b: this.cfx.b.type },
      pad: {
        a: this.held.a ? { ...this.held.a.preset, at: this.held.a.at } : null,
        b: this.held.b ? { ...this.held.b.preset, at: this.held.b.at } : null,
      },
      smp: {
        vol: Math.round(this.sampler.volume * 1000) / 1000,
        slots: this.sampler.slots.map((s) => (s?.ref ? { name: s.name, ref: s.ref } : null)),
        hits: [...this.hits],
      },
    };
  }

  /**
   * Take the room's effects. Sampler hits newer than any seen here fire now
   * (`now` is server time, ms: a hit older than a couple of seconds is let go).
   */
  apply(f: FxSnap, now: number, loadSample: (i: number, ref: string, name: string) => void): void {
    if (!f || typeof f !== "object") return;
    const b = f.beat;
    if (b && EFFECTS.some((e) => e.type === b.type)) {
      if (b.target !== this.beatTarget && (b.target === "a" || b.target === "b" || b.target === "master")) this.setTarget(b.target);
      if (b.type !== this.beat.type) this.beat.select(b.type);
      if (typeof b.beats === "number" && info(b.type).beats.includes(b.beats) && b.beats !== this.beat.beats) this.beat.setBeats(b.beats);
      if (Array.isArray(b.chain)) this.setChain([{ type: this.beat.type, beats: this.beat.beats }, ...b.chain.slice(0, CHAIN_MAX - 1)]);
      if (typeof b.level === "number" && Math.abs(b.level - this.beat.level) > 1e-3) this.setLevel(b.level);
      if (typeof b.on === "boolean") this.setOn(b.on);
    }
    for (const ch of CHS) {
      const t = f.cfx?.[ch];
      if (t && t !== this.cfx[ch].type && ["filter", "space", "dubecho", "noise", "crush"].includes(t)) this.cfx[ch].setType(t);
      const p = f.pad?.[ch] ?? null;
      const mine = this.held[ch];
      if (!p && mine) this.padFx(ch, null);
      else if (p && EFFECTS.some((e) => e.type === p.type) && (!mine || mine.at !== p.at)) this.padFx(ch, { mode: "padfx1", i: -1, preset: { type: p.type, beats: p.beats, level: p.level } }, p.at);
    }
    const s = f.smp;
    if (s) {
      if (typeof s.vol === "number" && Math.abs(s.vol - this.sampler.volume) > 1e-3) this.sampler.setVolume(s.vol);
      (s.slots ?? []).slice(0, SLOTS).forEach((x, i) => {
        const have = this.sampler.slots[i];
        if (!x) { if (have?.ref) this.sampler.clear(i); return; }
        if (have?.ref !== x.ref) loadSample(i, x.ref, String(x.name).slice(0, 60));
      });
      const seen = this.hits.length ? this.hits[this.hits.length - 1].at : 0;
      for (const h of s.hits ?? []) {
        if (h.at <= seen || typeof h.i !== "number" || h.i < 0 || h.i >= SLOTS) continue;
        if (now - h.at < 2500) { if (h.stop) this.sampler.stop(h.i); else this.sampler.play(h.i); }
        this.hits.push(h);
      }
      this.hits.sort((x, y) => x.at - y.at).splice(0, Math.max(0, this.hits.length - 8));
    }
    this.changed();
  }
}

/** A saved chain read back from storage: only effects amp has, at most three. */
function cleanPreset(p: unknown): FxPreset | null {
  if (!p || typeof p !== "object") return null;
  const { name, fx } = p as { name?: unknown; fx?: unknown };
  if (typeof name !== "string" || !Array.isArray(fx)) return null;
  const ok = fx.filter((f): f is ChainFx => !!f && EFFECTS.some((e) => e.type === f.type) && typeof f.beats === "number" && info(f.type).beats.includes(f.beats)).slice(0, CHAIN_MAX);
  return ok.length ? { name: name.slice(0, 24), fx: ok } : null;
}
