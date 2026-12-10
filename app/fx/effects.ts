/**
 * Beat effects, as on a Pioneer mixer's BEAT FX and rekordbox's pad FX: each one
 * is timed to the beat. `retime` gives it the length of a beat in seconds and the
 * audio time of the next beat, so delays land on the beat and sweeps start on it.
 *
 * Every effect has an input and an output (app/fx/slot.ts routes them). How its
 * output mixes with the dry signal depends on its kind:
 * - "send" effects (delay, echo, ping pong, reverb) add to the dry signal; their
 *   tails ring out after they're switched off, as on a DJM.
 * - "insert" effects (flanger, phaser, filter, trans, roll, and the rest) replace part of it.
 */
export type FxType = "delay" | "echo" | "pingpong" | "reverb" | "flanger" | "phaser" | "filter" | "trans" | "roll"
  | "reso" | "autopan" | "glitch" | "pitch" | "crush" | "dist" | "brake";
export type FxKind = "send" | "insert";

export interface FxInfo {
  type: FxType;
  name: string;
  kind: FxKind;
  /** The beat fractions BEAT ◀ ▶ steps through, and where it starts (for PITCH: semitones). */
  beats: number[];
  start: number;
  /** What BEAT ◀ ▶ sets: beats (the default) or semitones. */
  unit?: "beats" | "semitones";
  /** Plays fully wet whatever the LEVEL (BRAKE stops the sound; half of it would be odd). */
  full?: boolean;
}

/** In the order BEAT FX SELECT steps through them. */
export const EFFECTS: FxInfo[] = [
  { type: "delay", name: "DELAY", kind: "send", beats: [1 / 8, 1 / 4, 1 / 2, 3 / 4, 1, 2, 4], start: 1 },
  { type: "echo", name: "ECHO", kind: "send", beats: [1 / 8, 1 / 4, 1 / 2, 3 / 4, 1, 2, 4], start: 1 },
  { type: "pingpong", name: "PING PONG", kind: "send", beats: [1 / 8, 1 / 4, 1 / 2, 3 / 4, 1, 2, 4], start: 1 / 2 },
  { type: "reverb", name: "REVERB", kind: "send", beats: [1 / 2, 1, 2, 4, 8], start: 2 },
  { type: "flanger", name: "FLANGER", kind: "insert", beats: [1, 2, 4, 8, 16, 32], start: 16 },
  { type: "phaser", name: "PHASER", kind: "insert", beats: [1, 2, 4, 8, 16, 32], start: 8 },
  { type: "filter", name: "FILTER", kind: "insert", beats: [1, 2, 4, 8, 16, 32], start: 8 },
  { type: "trans", name: "TRANS", kind: "insert", beats: [1 / 8, 1 / 4, 1 / 2, 3 / 4, 1, 2], start: 1 / 2 },
  { type: "roll", name: "ROLL", kind: "insert", beats: [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4], start: 1 / 2 },
  { type: "reso", name: "RESO", kind: "insert", beats: [1, 2, 4, 8, 16, 32], start: 8 },
  { type: "autopan", name: "AUTOPAN", kind: "insert", beats: [1 / 4, 1 / 2, 1, 2, 4, 8], start: 2 },
  { type: "glitch", name: "GLITCH", kind: "insert", beats: [1 / 4, 1 / 2, 1, 2], start: 1 },
  { type: "pitch", name: "PITCH", kind: "insert", beats: [-12, -7, -5, -3, -2, -1, 1, 2, 3, 5, 7, 12], start: 7, unit: "semitones" },
  { type: "crush", name: "CRUSH", kind: "insert", beats: [1], start: 1 },
  { type: "dist", name: "DIST", kind: "insert", beats: [1], start: 1 },
  { type: "brake", name: "BRAKE", kind: "insert", beats: [1 / 2, 1, 2, 4, 8, 16], start: 2, full: true },
];

export const info = (t: FxType): FxInfo => EFFECTS.find((e) => e.type === t)!;

/** What BEAT ◀ ▶ shows for an effect: a beat fraction, semitones (+7), or a dash where it sets nothing. */
export function amountLabel(t: FxType, b: number): string {
  const i = info(t);
  if (i.unit === "semitones") return `${b > 0 ? "+" : ""}${b}`;
  if (i.beats.length < 2) return "–";
  return beatsLabel(b);
}

/** A beat fraction as a DJ reads it: 1/4, 3/4, 1, 16. */
export function beatsLabel(b: number): string {
  if (b >= 1) return String(b);
  const n = Math.round(b * 16);
  const g = gcd(n, 16);
  return `${n / g}/${16 / g}`;
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

export interface Effect {
  readonly input: AudioNode;
  readonly output: AudioNode;
  /**
   * Beat length (s), the effect's beat fraction, and when the next beat is (audio
   * time). `align` starts sweeps again on that beat; otherwise only their speed
   * follows (a deck speeding up keeps its phase).
   */
  retime(beatSec: number, beats: number, nextBeat: number, align: boolean): void;
  /** Switched on at `at`: effects that capture or start a sweep do it here. */
  engage(at: number): void;
  dispose(): void;
}

const MAX_DELAY = 8;
const RAMP = 0.004;

/** A beat fraction of a beat, in seconds, kept within what a delay line holds. */
const span = (beatSec: number, beats: number) => Math.min(MAX_DELAY - 0.01, Math.max(0.005, beatSec * beats));

function gain(ctx: BaseAudioContext, v = 1): GainNode {
  const g = ctx.createGain();
  g.gain.value = v;
  return g;
}

/**
 * DELAY, ECHO and PING PONG as taps: the sound again after 1, 2, 3… beat
 * fractions, each tap its own delay line, quieter and darker than the last. No
 * feedback loop: a loop in Web Audio adds a render quantum (about 3 ms) every
 * time round, so repeats would drift off the beat; taps land exactly on it.
 */
export interface TapStyle { count: number; decay: number; dark: number; pan: boolean }
const TAPS: Record<"delay" | "echo" | "pingpong", TapStyle> = {
  delay: { count: 1, decay: 1, dark: 1, pan: false },
  echo: { count: 10, decay: 0.6, dark: 0.82, pan: false },
  pingpong: { count: 10, decay: 0.62, dark: 0.9, pan: true },
};

export class Taps implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  private taps: { delay: DelayNode; gain: GainNode; level: number }[] = [];

  constructor(private ctx: BaseAudioContext, style: TapStyle, filter: BiquadFilterType = "lowpass", from = 6000) {
    this.input = gain(ctx);
    this.output = gain(ctx);
    let mono: AudioNode = this.input;
    if (style.pan) {
      const m = gain(ctx, 0.8);
      m.channelCount = 1;
      m.channelCountMode = "explicit";
      this.input.connect(m);
      mono = m;
    }
    for (let k = 0; k < style.count; k++) {
      const delay = ctx.createDelay(MAX_DELAY);
      const tone = ctx.createBiquadFilter();
      tone.type = filter;
      tone.frequency.value = style.dark === 1 ? 18000 : from * Math.pow(style.dark, k);
      if (filter === "bandpass") tone.Q.value = 0.7 + k * 0.25;
      const level = Math.pow(style.decay, k);
      const g = gain(ctx, level);
      mono.connect(delay).connect(tone).connect(g);
      if (style.pan) {
        const p = ctx.createStereoPanner();
        p.pan.value = k % 2 === 0 ? -1 : 1;
        g.connect(p).connect(this.output);
      } else g.connect(this.output);
      this.taps.push({ delay, gain: g, level });
    }
  }

  retime(beatSec: number, beats: number): void {
    const L = Math.max(0.005, beatSec * beats), t = this.ctx.currentTime;
    this.taps.forEach((tap, k) => {
      const at = L * (k + 1);
      // Past what a delay line holds, a tap rests.
      tap.delay.delayTime.setTargetAtTime(Math.min(MAX_DELAY - 0.01, at), t, 0.02);
      tap.gain.gain.setTargetAtTime(at < MAX_DELAY - 0.01 ? tap.level : 0, t, 0.02);
    });
  }

  engage(): void {}

  dispose(): void {
    this.input.disconnect();
    this.output.disconnect();
  }
}

/** REVERB: a room whose tail lasts the chosen number of beats. */
class Reverb implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  private conv: ConvolverNode;
  private length = 0;

  constructor(private ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx);
    this.conv = ctx.createConvolver();
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 180; // a reverb on the kick turns the mix to mud
    this.input.connect(hp).connect(this.conv).connect(this.output);
  }

  retime(beatSec: number, beats: number): void {
    const seconds = Math.min(6, Math.max(0.4, beatSec * beats));
    if (Math.abs(seconds - this.length) / seconds < 0.1) return;
    this.length = seconds;
    this.conv.buffer = impulse(this.ctx, seconds);
  }

  engage(): void {}

  dispose(): void {
    this.input.disconnect();
    this.output.disconnect();
  }
}

/** A room's echo: noise that dies away (exponentially), darker as it goes, a little different in each ear. */
export function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const sr = ctx.sampleRate, n = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const x = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const k = 0.15 + 0.8 * t; // the tail darkens
      lp += (Math.random() * 2 - 1 - lp) * (1 - k);
      x[i] = lp * Math.pow(1 - t, 3) * (i < sr * 0.004 ? i / (sr * 0.004) : 1);
    }
  }
  return buf;
}

/**
 * An LFO, one cycle every `beats` beats, starting on the next beat so sweeps
 * line up with the music. Drives an AudioParam between lo and hi.
 */
class Lfo {
  private osc: OscillatorNode | null = null;
  private depth: GainNode;
  private offset: ConstantSourceNode;

  constructor(private ctx: BaseAudioContext, param: AudioParam, lo: number, hi: number, private wave: OscillatorType = "triangle") {
    this.depth = gain(ctx, (hi - lo) / 2);
    this.offset = ctx.createConstantSource();
    this.offset.offset.value = (hi + lo) / 2;
    param.value = 0;
    this.offset.connect(param);
    this.depth.connect(param);
    this.offset.start();
  }

  retime(periodSec: number, at: number, align: boolean): void {
    if (this.osc && !align) { this.osc.frequency.setTargetAtTime(1 / Math.max(0.05, periodSec), this.ctx.currentTime, 0.05); return; }
    const old = this.osc;
    const osc = this.ctx.createOscillator();
    osc.type = this.wave;
    osc.frequency.value = 1 / Math.max(0.05, periodSec);
    osc.connect(this.depth);
    // Start a quarter cycle early so a triangle is at its low point on the beat.
    osc.start(Math.max(this.ctx.currentTime, at - periodSec / 4));
    if (old) old.stop(Math.max(this.ctx.currentTime, at - periodSec / 4));
    this.osc = osc;
  }

  dispose(): void {
    try { this.osc?.stop(); } catch { /* already stopped */ }
    this.offset.stop();
    this.offset.disconnect();
    this.depth.disconnect();
  }
}

/** FLANGER: a jet sweep, one cycle every few bars. Its output is the dry and swept sound together. */
class Flanger implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  private lfo: Lfo;
  private lfo2: Lfo;

  constructor(ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx);
    // Two swept copies against the dry sound: the comb of a jet. No feedback loop (in Web Audio a loop's delay
    // can't go under a render quantum, about 3 ms, and a flanger sweeps below that).
    const delay = ctx.createDelay(0.05), delay2 = ctx.createDelay(0.05);
    const second = gain(ctx, 0.5);
    this.input.connect(this.output);
    this.input.connect(delay).connect(this.output);
    delay.connect(delay2).connect(second).connect(this.output);
    this.lfo = new Lfo(ctx, delay.delayTime, 0.0005, 0.006);
    this.lfo2 = new Lfo(ctx, delay2.delayTime, 0.0005, 0.006);
  }

  retime(beatSec: number, beats: number, nextBeat: number, align: boolean): void { this.lfo.retime(beatSec * beats, nextBeat, align); this.lfo2.retime(beatSec * beats, nextBeat, align); }
  engage(): void {}
  dispose(): void { this.lfo.dispose(); this.lfo2.dispose(); this.input.disconnect(); this.output.disconnect(); }
}

/** PHASER: notches swept up and down, one cycle every few beats. */
class Phaser implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  private lfos: Lfo[] = [];

  constructor(ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx);
    let node: AudioNode = this.input;
    for (let i = 0; i < 6; i++) {
      const ap = ctx.createBiquadFilter();
      ap.type = "allpass";
      ap.Q.value = 0.6;
      node.connect(ap);
      node = ap;
      this.lfos.push(new Lfo(ctx, ap.frequency, 250 * (1 + i * 0.35), 2800 * (1 + i * 0.35)));
    }
    this.input.connect(this.output);
    node.connect(this.output);
  }

  retime(beatSec: number, beats: number, nextBeat: number, align: boolean): void { for (const l of this.lfos) l.retime(beatSec * beats, nextBeat, align); }
  engage(): void {}
  dispose(): void { for (const l of this.lfos) l.dispose(); this.input.disconnect(); this.output.disconnect(); }
}

/** FILTER: a resonant filter swept up and down, one cycle every few beats. */
class Sweep implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  private lfo: Lfo;

  constructor(ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx);
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.Q.value = 6;
    this.input.connect(f).connect(this.output);
    this.lfo = new Lfo(ctx, f.frequency, 300, 9000, "sine");
  }

  retime(beatSec: number, beats: number, nextBeat: number, align: boolean): void { this.lfo.retime(beatSec * beats, nextBeat, align); }
  engage(): void {}
  dispose(): void { this.lfo.dispose(); this.input.disconnect(); this.output.disconnect(); }
}

/** TRANS: the sound cut on and off in time, a beat fraction at a time. */
class Trans implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  private gate: GainNode;
  private osc: OscillatorNode | null = null;
  private shape: BiquadFilterNode;
  private square: WaveShaperNode;
  private scale: GainNode;
  private offset: ConstantSourceNode;

  constructor(private ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx);
    this.gate = gain(ctx, 0);
    this.input.connect(this.gate).connect(this.output);
    // A square wave (a sine squared off: Web Audio's own square overshoots and is scaled down to fit),
    // softened a little so the cuts don't click, drives the gate 0..1.
    this.square = ctx.createWaveShaper();
    this.square.curve = squareCurve();
    this.shape = ctx.createBiquadFilter();
    this.shape.type = "lowpass";
    this.shape.frequency.value = 180;
    this.scale = gain(ctx, 0.5);
    this.offset = ctx.createConstantSource();
    this.offset.offset.value = 0.5;
    this.square.connect(this.shape).connect(this.scale).connect(this.gate.gain);
    this.offset.connect(this.gate.gain);
    this.offset.start();
  }

  retime(beatSec: number, beats: number, nextBeat: number, align: boolean): void {
    if (this.osc && !align) { this.osc.frequency.setTargetAtTime(1 / span(beatSec, beats), this.ctx.currentTime, 0.05); return; }
    const old = this.osc, at = Math.max(this.ctx.currentTime, nextBeat);
    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = 1 / span(beatSec, beats);
    osc.connect(this.square);
    osc.start(at);
    if (old) old.stop(at);
    this.osc = osc;
  }

  engage(): void {}
  dispose(): void { try { this.osc?.stop(); } catch { /* */ } this.offset.stop(); this.input.disconnect(); this.output.disconnect(); }
}

/**
 * ROLL where there's no AudioWorklet: the slice of a beat fraction from the
 * moment it's switched on, played over and over (a delay line fed back on itself,
 * which drifts by a render quantum each time round). While the first slice is captured you hear the sound as it is;
 * then the delay line, fed back on itself at full, repeats it exactly.
 */
class Roll implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  private capture: GainNode;
  private live: GainNode;
  private replay: GainNode;
  private delay: DelayNode;
  private loop: GainNode;
  private length = 0.25;

  constructor(private ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx);
    this.capture = gain(ctx, 0);
    this.live = gain(ctx, 1);
    this.replay = gain(ctx, 0);
    this.delay = ctx.createDelay(MAX_DELAY);
    this.loop = gain(ctx, 1);
    this.input.connect(this.live).connect(this.output);
    this.input.connect(this.capture).connect(this.delay);
    this.delay.connect(this.loop).connect(this.delay);
    this.delay.connect(this.replay).connect(this.output);
  }

  retime(beatSec: number, beats: number, _nextBeat: number, align: boolean): void {
    const next = span(beatSec, beats);
    if (!align || Math.abs(next - this.length) < 0.001) return; // the slice keeps its length while the tempo moves
    this.length = next;
    if (this.replay.gain.value > 0.5) this.engage(this.ctx.currentTime); // a new size while rolling: roll from here
  }

  engage(at: number): void {
    const L = this.length;
    for (const g of [this.loop, this.capture, this.live, this.replay]) g.gain.cancelScheduledValues(at - RAMP);
    // Empty the loop, set its length, then take one slice and let it go round.
    this.loop.gain.setValueAtTime(0, at);
    this.delay.delayTime.setValueAtTime(L, at);
    this.loop.gain.setValueAtTime(1, at + L);
    step(this.capture.gain, 0, 1, at);
    step(this.capture.gain, 1, 0, at + L);
    step(this.live.gain, this.live.gain.value, 1, at);
    step(this.live.gain, 1, 0, at + L);
    step(this.replay.gain, this.replay.gain.value, 0, at);
    step(this.replay.gain, 0, 1, at + L);
  }

  dispose(): void { this.input.disconnect(); this.loop.disconnect(); this.output.disconnect(); }
}

/** The sound as it is (an effect this browser can't do). */
class Through implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  constructor(ctx: BaseAudioContext) { this.input = gain(ctx); this.output = this.input; }
  retime(): void {}
  engage(): void {}
  dispose(): void { this.input.disconnect(); }
}

/** -1 below zero, +1 above, with a steep ramp between (a sine through it is a square that starts on its rise). */
function squareCurve(): Float32Array<ArrayBuffer> {
  const n = 1024, c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = Math.tanh(((i / (n - 1)) * 2 - 1) * 400);
  return c;
}

/** From one value to another, a few ms either side of `at` (no click). */
function step(p: AudioParam, from: number, to: number, at: number): void {
  p.setValueAtTime(from, Math.max(0, at - RAMP));
  p.linearRampToValueAtTime(to, at);
}

/**
 * ROLL, exactly: an AudioWorklet keeps the last few seconds of the sound. Rolling,
 * it plays the slice from the moment it was switched on, over and over, to the
 * sample; the slice stays put however long the roll lasts.
 */
const ROLL_WORKLET = `
class AmpRoll extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "start", defaultValue: -1, minValue: -1, maxValue: 1e7, automationRate: "k-rate" },
      { name: "len", defaultValue: 0.25, minValue: 0.003, maxValue: 8, automationRate: "k-rate" },
    ];
  }
  constructor() {
    super();
    this.size = Math.ceil(sampleRate * 9);
    this.ring = [new Float32Array(this.size), new Float32Array(this.size)];
  }
  process(inputs, outputs, params) {
    const inp = inputs[0], out = outputs[0], n = out[0].length;
    const start = params.start[0] < 0 ? -1 : Math.round(params.start[0] * sampleRate);
    const len = Math.max(128, Math.round(params.len[0] * sampleRate));
    for (let i = 0; i < n; i++) {
      const f = currentFrame + i;
      const rolling = start >= 0 && f >= start + len;
      for (let c = 0; c < out.length; c++) {
        const x = (inp[c] ?? inp[0] ?? [])[i] ?? 0;
        const ring = this.ring[c & 1];
        if (!rolling) { ring[f % this.size] = x; out[c][i] = x; }
        else out[c][i] = ring[(start + ((f - start) % len)) % this.size];
      }
    }
    return true;
  }
}
registerProcessor("amp-roll", AmpRoll);

class AmpCrush extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: "bits", defaultValue: 5, minValue: 1, maxValue: 16, automationRate: "k-rate" }, { name: "down", defaultValue: 8, minValue: 1, maxValue: 64, automationRate: "k-rate" }]; }
  constructor() { super(); this.held = [0, 0]; this.n = 0; }
  process(inputs, outputs, params) {
    const inp = inputs[0], out = outputs[0], steps = Math.pow(2, params.bits[0] - 1), down = Math.round(params.down[0]);
    for (let i = 0; i < out[0].length; i++, this.n++) {
      for (let c = 0; c < out.length; c++) {
        if (this.n % down === 0) { const x = (inp[c] ?? inp[0] ?? [])[i] ?? 0; this.held[c & 1] = Math.round(x * steps) / steps; }
        out[c][i] = this.held[c & 1];
      }
    }
    return true;
  }
}
registerProcessor("amp-crush", AmpCrush);

class AmpGlitch extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: "t0", defaultValue: 0, minValue: 0, maxValue: 1e7, automationRate: "k-rate" }, { name: "period", defaultValue: 0.5, minValue: 0.01, maxValue: 8, automationRate: "k-rate" }, { name: "slice", defaultValue: 0.06, minValue: 0.003, maxValue: 1, automationRate: "k-rate" }]; }
  constructor() { super(); this.size = Math.ceil(sampleRate * 9); this.ring = [new Float32Array(this.size), new Float32Array(this.size)]; }
  process(inputs, outputs, params) {
    const inp = inputs[0], out = outputs[0];
    const t0 = Math.round(params.t0[0] * sampleRate), P = Math.max(128, Math.round(params.period[0] * sampleRate)), S = Math.max(64, Math.min(P, Math.round(params.slice[0] * sampleRate)));
    for (let i = 0; i < out[0].length; i++) {
      const f = currentFrame + i, ph = (((f - t0) % P) + P) % P, start = f - ph;
      for (let c = 0; c < out.length; c++) {
        const x = (inp[c] ?? inp[0] ?? [])[i] ?? 0, ring = this.ring[c & 1];
        ring[f % this.size] = x;
        // each stretch: its first slice as it comes, then that slice again and again
        out[c][i] = ph < S ? x : ring[(start + (ph % S)) % this.size];
      }
    }
    return true;
  }
}
registerProcessor("amp-glitch", AmpGlitch);

class AmpPitch extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: "ratio", defaultValue: 1, minValue: 0.25, maxValue: 4, automationRate: "k-rate" }]; }
  constructor() { super(); this.size = 1 << 15; this.ring = [new Float32Array(this.size), new Float32Array(this.size)]; this.w = 0; this.grain = Math.round(sampleRate * 0.06); this.d = 0; }
  process(inputs, outputs, params) {
    const inp = inputs[0], out = outputs[0], r = params.ratio[0], G = this.grain, M = this.size - 1;
    for (let i = 0; i < out[0].length; i++) {
      for (let c = 0; c < out.length; c++) this.ring[c & 1][this.w & M] = (inp[c] ?? inp[0] ?? [])[i] ?? 0;
      // two read heads, half a grain apart, drifting through a grain-long window at the new speed; each fades in and out
      this.d = (this.d + (1 - r) + G) % G;
      for (let c = 0; c < out.length; c++) {
        const ring = this.ring[c & 1]; let y = 0;
        for (const off of [0, G / 2]) {
          const d = (this.d + off) % G, w = Math.sin((Math.PI * d) / G);
          const pos = this.w - d - 64, p0 = Math.floor(pos), fr = pos - p0;
          y += w * w * (ring[p0 & M] * (1 - fr) + ring[(p0 + 1) & M] * fr);
        }
        out[c][i] = y;
      }
      this.w++;
    }
    return true;
  }
}
registerProcessor("amp-pitch", AmpPitch);
`;

const worklets = new WeakSet<BaseAudioContext>();
/** A worklet node's parameter (AudioParamMap is a read-only Map). */
const param = (n: AudioWorkletNode, name: string) => (n.parameters as unknown as Map<string, AudioParam>).get(name)!;

/** Load the effects' worklets into a context (where it has AudioWorklet). Effects made before this use their plain versions. */
export async function loadWorklets(ctx: BaseAudioContext): Promise<void> {
  if (worklets.has(ctx) || !ctx.audioWorklet) return;
  const url = URL.createObjectURL(new Blob([ROLL_WORKLET], { type: "text/javascript" }));
  try {
    await ctx.audioWorklet.addModule(url);
    worklets.add(ctx);
  } catch { /* the plain roll it is */ } finally {
    URL.revokeObjectURL(url);
  }
}

class WorkletRoll implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  private node: AudioWorkletNode;
  private length = 0.25;
  private rolling = false;
  /** A beat on the audio clock: the slice starts on the beat grid. */
  private beatAt: number | null = null;

  constructor(private ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx);
    this.node = new AudioWorkletNode(ctx, "amp-roll", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    this.input.connect(this.node).connect(this.output);
  }

  retime(beatSec: number, beats: number, nextBeat: number, align: boolean): void {
    this.beatAt = nextBeat;
    const next = span(beatSec, beats);
    if (!align || Math.abs(next - this.length) < 0.001) return;
    this.length = next;
    if (this.rolling) this.engage(this.ctx.currentTime);
  }

  engage(now: number): void {
    this.rolling = true;
    // From the last point of its own size on the beat grid (the worklet still has that sound), so the roll is on the beat.
    const L = this.length, b = this.beatAt;
    const at = b === null ? now : b + Math.floor((now - b) / L + 1e-9) * L;
    // Parameters, not messages: they land on the audio clock, exactly (and in an offline render too).
    const t = this.ctx.currentTime;
    param(this.node, "len").setValueAtTime(this.length, t);
    param(this.node, "start").setValueAtTime(at, t);
  }

  dispose(): void {
    param(this.node, "start").setValueAtTime(-1, this.ctx.currentTime);
    this.input.disconnect();
    this.node.disconnect();
    this.output.disconnect();
  }
}

/** RESO: a resonant four-pole low-pass rising over the chosen beats, then starting again: a build. */
class Reso implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  /** -1..1 along each rise, on the audio clock: drives the cutoff through an octave curve. */
  private ramp: ConstantSourceNode;

  constructor(private ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx, 0.8);
    const a = ctx.createBiquadFilter(), b = ctx.createBiquadFilter();
    a.type = b.type = "lowpass"; a.Q.value = 0.7; b.Q.value = 12;
    this.input.connect(a).connect(b).connect(this.output);
    // -1..1 to 120 Hz .. ~11 kHz, even in octaves (as an ear hears a sweep)
    const oct = ctx.createWaveShaper(), curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) curve[i] = (120 * Math.pow(2, (i / 1023) * 6.5)) / 12000;
    oct.curve = curve;
    const toHz = gain(ctx, 12000);
    this.ramp = ctx.createConstantSource(); this.ramp.offset.value = -1;
    a.frequency.value = 0; b.frequency.value = 0;
    this.ramp.connect(oct).connect(toHz);
    toHz.connect(a.frequency); toHz.connect(b.frequency);
    this.ramp.start();
  }

  retime(beatSec: number, beats: number, nextBeat: number): void {
    const P = Math.max(0.1, beatSec * beats), now = this.ctx.currentTime, o = this.ramp.offset;
    // the rise that's under way now, in step with the beat grid, then the next ones
    const c0 = nextBeat - Math.ceil((nextBeat - now) / P) * P;
    o.cancelScheduledValues(now);
    o.setValueAtTime(-1 + (2 * (now - c0)) / P, now);
    for (let k = 1; k <= 64; k++) {
      const c = c0 + k * P;
      o.linearRampToValueAtTime(1, c - 0.003);
      o.setValueAtTime(-1, c);
    }
  }

  engage(): void {}
  dispose(): void { this.ramp.stop(); this.input.disconnect(); this.output.disconnect(); }
}

/** AUTOPAN: the sound swings from one side to the other, one round trip every few beats. */
class AutoPan implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  private lfo: Lfo;

  constructor(ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx);
    const pan = ctx.createStereoPanner();
    this.input.connect(pan).connect(this.output);
    this.lfo = new Lfo(ctx, pan.pan, -1, 1, "sine");
  }

  retime(beatSec: number, beats: number, nextBeat: number, align: boolean): void { this.lfo.retime(beatSec * beats, nextBeat, align); }
  engage(): void {}
  dispose(): void { this.lfo.dispose(); this.input.disconnect(); this.output.disconnect(); }
}

/** DIST: overdrive, warm and loud, with the top end rounded off. */
class Dist implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  constructor(ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx, 0.55);
    const drive = gain(ctx, 4), shaper = ctx.createWaveShaper(), tone = ctx.createBiquadFilter();
    const c = new Float32Array(2048);
    for (let i = 0; i < 2048; i++) { const x = (i / 2047) * 2 - 1; c[i] = Math.tanh(3 * x) / Math.tanh(3); }
    shaper.curve = c; shaper.oversample = "4x";
    tone.type = "lowpass"; tone.frequency.value = 6500;
    this.input.connect(drive).connect(shaper).connect(tone).connect(this.output);
  }
  retime(): void {}
  engage(): void {}
  dispose(): void { this.input.disconnect(); this.output.disconnect(); }
}

/** CRUSH where there's no AudioWorklet: fewer bits only (a staircase). */
class PlainCrush implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  constructor(ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx);
    const shaper = ctx.createWaveShaper(), c = new Float32Array(4096), steps = 16;
    for (let i = 0; i < 4096; i++) { const x = (i / 4095) * 2 - 1; c[i] = Math.round(x * steps) / steps; }
    shaper.curve = c;
    this.input.connect(shaper).connect(this.output);
  }
  retime(): void {}
  engage(): void {}
  dispose(): void { this.input.disconnect(); this.output.disconnect(); }
}

/** CRUSH: fewer bits and a lower sample rate (an AudioWorklet holds each sample for several). */
class Crush implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  private node: AudioWorkletNode;
  constructor(ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx);
    this.node = new AudioWorkletNode(ctx, "amp-crush", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    this.input.connect(this.node).connect(this.output);
  }
  retime(): void {}
  engage(): void {}
  dispose(): void { this.input.disconnect(); this.node.disconnect(); this.output.disconnect(); }
}

/**
 * GLITCH: in every stretch of the chosen beats (from the beat grid), the first eighth is
 * played and kept, and the rest of the stretch repeats it: a stutter that starts fresh
 * on the beat each time.
 */
class Glitch implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  private node: AudioWorkletNode;
  constructor(private ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx);
    this.node = new AudioWorkletNode(ctx, "amp-glitch", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    this.input.connect(this.node).connect(this.output);
  }
  retime(beatSec: number, beats: number, nextBeat: number): void {
    const t = this.ctx.currentTime, period = span(beatSec, beats);
    param(this.node, "period").setValueAtTime(period, t);
    param(this.node, "slice").setValueAtTime(Math.max(0.01, period / 8), t);
    param(this.node, "t0").setValueAtTime(nextBeat, t);
  }
  engage(): void {}
  dispose(): void { this.input.disconnect(); this.node.disconnect(); this.output.disconnect(); }
}

/** PITCH: the sound up or down by semitones, the tempo as it is (two grains crossfaded, an AudioWorklet). */
class Pitch implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  private node: AudioWorkletNode;
  constructor(private ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx);
    this.node = new AudioWorkletNode(ctx, "amp-pitch", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    this.input.connect(this.node).connect(this.output);
  }
  retime(_beatSec: number, semitones: number): void {
    param(this.node, "ratio").setValueAtTime(Math.pow(2, semitones / 12), this.ctx.currentTime);
  }
  engage(): void {}
  dispose(): void { this.input.disconnect(); this.node.disconnect(); this.output.disconnect(); }
}

/**
 * BRAKE: the sound slows to a stop over the chosen beats, as a turntable does when its
 * motor is switched off (a delay line whose delay grows faster and faster), then silence.
 */
class Brake implements Effect {
  readonly input: GainNode;
  readonly output: GainNode;
  private delay: DelayNode;
  private gate: GainNode;
  private T = 1;
  constructor(private ctx: BaseAudioContext) {
    this.input = gain(ctx);
    this.output = gain(ctx);
    this.delay = ctx.createDelay(MAX_DELAY);
    this.gate = gain(ctx, 1);
    this.input.connect(this.delay).connect(this.gate).connect(this.output);
  }
  retime(beatSec: number, beats: number): void { this.T = Math.min(2 * (MAX_DELAY - 0.1), Math.max(0.2, beatSec * beats)); }
  engage(at: number): void {
    // speed 1 - t/T: the delay grows by t²/2T, reaching T/2 as the sound stops
    const T = this.T, n = 256, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) { const t = (i / (n - 1)) * T; curve[i] = (t * t) / (2 * T); }
    this.delay.delayTime.cancelScheduledValues(at);
    this.delay.delayTime.setValueAtTime(0, at);
    this.delay.delayTime.setValueCurveAtTime(curve, at, T);
    this.gate.gain.setValueAtTime(1, at + T * 0.92);
    this.gate.gain.linearRampToValueAtTime(0, at + T);
  }
  dispose(): void { this.input.disconnect(); this.output.disconnect(); }
}

export function createEffect(ctx: BaseAudioContext, type: FxType): Effect {
  switch (type) {
    case "delay": case "echo": case "pingpong": return new Taps(ctx, TAPS[type]);
    case "reverb": return new Reverb(ctx);
    case "flanger": return new Flanger(ctx);
    case "phaser": return new Phaser(ctx);
    case "filter": return new Sweep(ctx);
    case "trans": return new Trans(ctx);
    case "roll": return worklets.has(ctx) ? new WorkletRoll(ctx) : new Roll(ctx);
    case "reso": return new Reso(ctx);
    case "autopan": return new AutoPan(ctx);
    case "dist": return new Dist(ctx);
    case "crush": return worklets.has(ctx) ? new Crush(ctx) : new PlainCrush(ctx);
    // where there's no AudioWorklet these play through as they are
    case "glitch": return worklets.has(ctx) ? new Glitch(ctx) : new Through(ctx);
    case "pitch": return worklets.has(ctx) ? new Pitch(ctx) : new Through(ctx);
    case "brake": return new Brake(ctx);
  }
}

/**
 * How much dry and how much effect at a LEVEL/DEPTH. Send effects keep the dry
 * signal whole and add the effect; insert effects trade one for the other
 * (flanger and phaser already carry the dry sound inside them).
 */
export function mixFor(type: FxType, depth: number): { dry: number; wet: number } {
  const d = Math.max(0, Math.min(1, depth));
  if (info(type).full) return { dry: 0, wet: 1 };
  switch (info(type).kind) {
    case "send": return { dry: 1, wet: d };
    default: return { dry: 1 - d, wet: d };
  }
}

