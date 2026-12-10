/**
 * An effect unit, as the BEAT FX section of a DJM: one effect at a time, its beat
 * fraction, LEVEL/DEPTH and ON. It plays through an insert point in the mixer (a
 * slot: a channel or the master), timed by a clock (the beat of the deck it's on).
 *
 *   slot.input ─┬─ dry ────────────────────┬─ slot.output
 *               └─ send ─ effect ─ wet ────┘
 *
 * When an effect is switched off or replaced, its send closes but its wet stays
 * open for a few seconds, so echoes and reverb ring out as they do on a mixer.
 */
import { createEffect, info, mixFor, type Effect, type FxType } from "./effects";

/** An insert point in the mixer. */
export class FxSlot {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly dry: GainNode;

  constructor(readonly ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dry = ctx.createGain();
    this.input.connect(this.dry).connect(this.output);
  }
}

/** Where the beat is, for an effect to follow: a beat's length and the audio time of the next one. */
export interface FxClock {
  (): { beatSec: number; nextBeat: number } | null;
}

/** When there's no beat to follow (nothing playing with a grid): 120 BPM, starting now. */
const FREE = (ctx: BaseAudioContext) => ({ beatSec: 0.5, nextBeat: ctx.currentTime });
const TAIL_SECONDS = 8;
const TC = 0.008;

interface Running { effect: Effect; send: GainNode; wet: GainNode; type: FxType; slot: FxSlot }

export class FxUnit {
  type: FxType;
  beats: number;
  /** LEVEL/DEPTH, 0..1. */
  level = 0.5;
  on = false;
  private run: Running | null = null;
  private slot: FxSlot | null = null;
  private lastBeat = 0;

  constructor(private ctx: BaseAudioContext, private clock: FxClock, type: FxType = "echo") {
    this.type = type;
    this.beats = info(type).start;
  }

  get target(): FxSlot | null {
    return this.slot;
  }

  /** Play through this slot (the effect moves; a tail on the old one is cut). */
  mount(slot: FxSlot | null): void {
    if (slot === this.slot) return;
    const was = this.on;
    if (this.run) this.retire(true);
    if (this.slot) ramp(this.slot.dry.gain, 1, this.ctx.currentTime);
    this.slot = slot;
    if (was && slot) this.start();
  }

  select(type: FxType): void {
    if (type === this.type) return;
    this.type = type;
    const choices = info(type).beats;
    if (!choices.includes(this.beats)) this.beats = info(type).start;
    if (this.on) { this.retire(false); this.start(); }
  }

  /** BEAT ◀ ▶: the next shorter or longer beat fraction this effect has. */
  stepBeats(dir: -1 | 1): void {
    const choices = info(this.type).beats;
    const i = choices.indexOf(this.beats);
    this.setBeats(choices[Math.max(0, Math.min(choices.length - 1, (i < 0 ? choices.indexOf(info(this.type).start) : i) + dir))]);
  }

  setBeats(b: number): void {
    this.beats = b;
    this.retime(true);
  }

  setLevel(v: number): void {
    this.level = Math.max(0, Math.min(1, v));
    if (this.on) this.applyMix(this.ctx.currentTime);
  }

  setOn(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    if (on) this.start();
    else this.retire(false);
  }

  /** Every frame: follow the tempo (an effect stays on the beat as the deck speeds up or slows down). */
  tick(): void {
    if (this.run) this.retime(false);
  }

  private start(): void {
    const slot = this.slot;
    if (!slot) return;
    const effect = createEffect(this.ctx, this.type);
    const send = this.ctx.createGain(), wet = this.ctx.createGain();
    send.gain.value = 0;
    wet.gain.value = 0;
    slot.input.connect(send).connect(effect.input);
    effect.output.connect(wet).connect(slot.output);
    this.run = { effect, send, wet, type: this.type, slot };
    const c = this.clock() ?? FREE(this.ctx);
    this.lastBeat = c.beatSec;
    effect.retime(c.beatSec, this.beats, c.nextBeat, true);
    const at = this.ctx.currentTime + 0.005;
    effect.engage(at);
    ramp(send.gain, 1, at);
    this.applyMix(at);
  }

  /** Switch the running effect off: inserts stop now, sends ring out. */
  private retire(cut: boolean): void {
    const r = this.run;
    if (!r) return;
    this.run = null;
    const now = this.ctx.currentTime;
    ramp(r.send.gain, 0, now);
    ramp(r.slot.dry.gain, 1, now);
    const tail = !cut && info(r.type).kind === "send";
    if (!tail) ramp(r.wet.gain, 0, now);
    setTimeout(() => {
      r.send.disconnect();
      r.wet.disconnect();
      r.effect.dispose();
    }, tail ? TAIL_SECONDS * 1000 : 100);
  }

  private applyMix(at: number): void {
    const r = this.run;
    if (!r) return;
    const m = mixFor(r.type, this.level);
    ramp(r.slot.dry.gain, m.dry, at);
    ramp(r.wet.gain, m.wet, at);
  }

  private retime(force: boolean): void {
    const r = this.run;
    if (!r) return;
    const c = this.clock() ?? FREE(this.ctx);
    if (!force && Math.abs(c.beatSec - this.lastBeat) < 0.0005) return;
    this.lastBeat = c.beatSec;
    r.effect.retime(c.beatSec, this.beats, c.nextBeat, true);
  }
}

function ramp(p: AudioParam, v: number, at: number): void {
  p.cancelScheduledValues(at);
  p.setTargetAtTime(v, at, TC);
}
