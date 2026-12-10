/**
 * Smart CFX: each channel's FILTER knob plays a colour effect with the filter, as
 * the SOUND COLOR FX on a DJM and Smart CFX in rekordbox. Turned either way from
 * the middle, the filter sweeps as before and the chosen effect comes in with it:
 *
 * - FILTER: the filter alone.
 * - SPACE: reverb, more the further the knob turns.
 * - DUB ECHO: an echo on the beat that feeds back and darkens, like a dub mixer.
 * - NOISE: white noise through the same filter, for risers and washes.
 * - CRUSH: the sound broken down to fewer bits.
 *
 * The middle of the knob is off for all of them.
 */
import { filterCutoffs, type Insert } from "../mix/mixer";
import { Taps, impulse } from "./effects";
import type { FxClock } from "./unit";

export type CfxType = "filter" | "space" | "dubecho" | "noise" | "crush";

export const CFX: { type: CfxType; name: string }[] = [
  { type: "filter", name: "FILTER" },
  { type: "space", name: "SPACE" },
  { type: "dubecho", name: "DUB ECHO" },
  { type: "noise", name: "NOISE" },
  { type: "crush", name: "CRUSH" },
];

export const cfxName = (t: CfxType) => CFX.find((c) => c.type === t)!.name;

const TC = 0.015;

export class ColorFx implements Insert {
  readonly input: GainNode;
  readonly output: GainNode;
  type: CfxType = "filter";
  private dry: GainNode;
  private space: GainNode;
  private echo: GainNode;
  private dub: Taps;
  private noise: GainNode;
  private noiseLp: BiquadFilterNode;
  private noiseHp: BiquadFilterNode;
  private crush: GainNode;
  private shaper: WaveShaperNode;
  private amount = 0;
  private beat = 0.5;
  private knob = 0;

  constructor(private ctx: BaseAudioContext, private clock: FxClock) {
    const g = (v = 1) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    this.input = g();
    this.output = g();
    this.dry = g();
    this.input.connect(this.dry).connect(this.output);

    // SPACE: a short hall.
    this.space = g(0);
    const conv = ctx.createConvolver();
    conv.buffer = impulse(ctx, 2.4);
    this.space.connect(conv).connect(this.output); // fed only while SPACE is chosen (a reverb costs even on silence)

    // DUB ECHO: every 3/4 of a beat, through a band that narrows as it repeats.
    this.echo = g(0);
    this.dub = new Taps(ctx, { count: 6, decay: 0.62, dark: 0.85, pan: false }, "bandpass", 1600);
    this.dub.retime(0.5, 0.75);
    this.echo.connect(this.dub.input);
    this.dub.output.connect(this.output);

    // NOISE: white noise, looped, through its own copy of the channel's filter.
    this.noise = g(0);
    this.noiseLp = ctx.createBiquadFilter();
    this.noiseLp.type = "lowpass";
    this.noiseHp = ctx.createBiquadFilter();
    this.noiseHp.type = "highpass";
    const src = ctx.createBufferSource();
    const sr = ctx.sampleRate, n = sr * 2, buf = ctx.createBuffer(1, n, sr);
    const x = buf.getChannelData(0);
    for (let i = 0; i < n; i++) x[i] = Math.random() * 2 - 1;
    src.buffer = buf;
    src.loop = true;
    src.connect(this.noise).connect(this.noiseLp).connect(this.noiseHp).connect(this.output);
    src.start();

    // CRUSH: fewer bits, mixed in as the knob turns.
    this.crush = g(0);
    const shaper = ctx.createWaveShaper();
    shaper.curve = crushCurve(5);
    this.shaper = shaper;
    shaper.connect(this.crush).connect(this.output);
  }

  setType(t: CfxType): void {
    if (t === this.type) return;
    const feed = (node: AudioNode, on: boolean) => { try { if (on) this.input.connect(node); else this.input.disconnect(node); } catch { /* not connected */ } };
    const was = this.type;
    this.type = t;
    // Only the chosen effect gets the channel's sound; the others rest.
    for (const [type, node] of [["space", this.space], ["dubecho", this.echo], ["crush", this.shaper]] as [CfxType, AudioNode][]) {
      if (type === was && type !== t) feed(node, false);
      if (type === t && type !== was) feed(node, true);
    }
    this.apply();
  }

  /** The channel's FILTER knob moved (-1 .. +1). */
  setKnob(v: number): void {
    this.knob = v;
    this.amount = Math.abs(v) < 0.04 ? 0 : Math.min(1, (Math.abs(v) - 0.04) / 0.96);
    this.apply();
  }

  /** Every frame: the dub echo stays on the beat. */
  tick(): void {
    if (this.type !== "dubecho" || !this.amount) return;
    const c = this.clock();
    if (c && Math.abs(c.beatSec - this.beat) > 0.0005) { this.beat = c.beatSec; this.dub.retime(c.beatSec, 0.75); }
  }

  private apply(): void {
    const t = this.ctx.currentTime, a = this.amount, is = (x: CfxType) => this.type === x;
    this.space.gain.setTargetAtTime(is("space") ? a * 0.9 : 0, t, TC);
    this.echo.gain.setTargetAtTime(is("dubecho") ? a * 0.8 : 0, t, TC);
    this.noise.gain.setTargetAtTime(is("noise") ? a * a * 0.22 : 0, t, TC);
    this.crush.gain.setTargetAtTime(is("crush") ? a : 0, t, TC);
    this.dry.gain.setTargetAtTime(is("crush") ? 1 - a * 0.85 : 1, t, TC);
    const f = filterCutoffs(this.knob);
    this.noiseLp.frequency.setTargetAtTime(Math.min(f.lp, 18000), t, TC);
    this.noiseHp.frequency.setTargetAtTime(f.hp, t, TC);
    if (is("dubecho")) this.tick();
  }
}

/** A staircase: the signal rounded to 2^bits levels. */
function crushCurve(bits: number): Float32Array<ArrayBuffer> {
  const n = 4096, steps = Math.pow(2, bits), curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.round(x * steps) / steps;
  }
  return curve;
}
