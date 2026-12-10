/**
 * The mixer: per channel a 3-band EQ (with kill), one filter knob (left = low
 * pass, right = high pass), a channel fader and a level meter; then a
 * crossfader into the master. Same layout as a two-channel club mixer.
 *
 * Headphones, like a DJM: each channel has a CUE button that sends it to the
 * headphones before the channel fader and crossfader, so a DJ can hear the next
 * track before anyone else does. The PHONES MIX knob blends cue and master, LEVEL
 * sets the volume, and MONO SPLIT puts cue in the left ear and master in the right.
 * A phone has one output (the headphones), so `output` is the headphone mix: with
 * nothing cued and MIX in the middle it is simply the master.
 *
 * Every track plays at the same loudness: each channel starts with an automatic gain from the
 * track's measured loudness (EBU R128, LUFS) to a common target, like ReplayGain. A limiter on the
 * output keeps peaks under full scale, so nothing clips on a phone's output.
 *
 * Effects plug in at insert points (app/fx): per channel, the color and pad effects
 * after the EQ and filter (before CUE and the fader), and BEAT FX after the channel
 * fader and the crossfader, as on a DJM, so an echo or reverb rings out when the fader
 * is pulled; one more on the master after the crossfader. The sampler plays into the
 * master bus. An effect can also be sent to the headphones alone (its CUE), to hear
 * it on a track before the room does.
 */
export interface Insert { input: AudioNode; output: AudioNode }
export type Ch = "a" | "b";

export interface ChannelState {
  hi: number; mid: number; low: number; // -1 (kill) .. 0 (flat) .. +1 (+6 dB)
  filter: number;                        // -1 low pass .. 0 off .. +1 high pass
  fader: number;                         // 0..1
}

export interface PhonesState {
  mix: number;    // -1 cue only .. 0 both .. +1 master only
  level: number;  // -1 silent .. +1 loudest
  split: boolean; // mono split: cue left, master right
}

export class Mixer {
  /** Everything heard: both channels after the crossfader, and the sampler. */
  readonly masterIn: GainNode;
  readonly master: GainNode;
  /** The music's dip for the mic's TALK OVER (app/room/mic.ts), after the master. */
  readonly duck: GainNode;
  /** The room's mic, heard after the dip (it isn't dipped itself). */
  readonly micIn: GainNode;
  /** What the phone plays: the headphone mix. */
  readonly output: AudioNode;
  readonly state: Record<Ch, ChannelState> = {
    a: { hi: 0, mid: 0, low: 0, filter: 0, fader: 0.8 },
    b: { hi: 0, mid: 0, low: 0, filter: 0, fader: 0.8 },
  };
  readonly cue: Record<Ch, boolean> = { a: false, b: false };
  readonly phones: PhonesState = { mix: 0, level: 0.8, split: false };
  /** -1 all A .. +1 all B. */
  xfader = 0;
  /**
   * The crossfader's curve, like a DJM's curve switch: 0 a smooth fade (both decks at full
   * in the middle, each fading over the whole travel), 1 a sharp cut (each deck at full until
   * the last few millimetres), for scratching.
   */
  xCurve = 0;
  /** A channel's knobs moved (color FX follow the filter knob). */
  onChannel: ((ch: Ch, s: ChannelState) => void) | null = null;
  /** Each channel's automatic gain, dB (from the track's loudness). */
  readonly autoGain: Record<Ch, number> = { a: 0, b: 0 };
  private nodes: Record<Ch, { trim: GainNode; low: BiquadFilterNode; mid: BiquadFilterNode; hi: BiquadFilterNode; lp: BiquadFilterNode; hp: BiquadFilterNode; post: GainNode; pfl: GainNode; fader: GainNode; x: GainNode; meter: AnalyserNode }>;
  /** The headphone cue bus, for an effect's CUE. */
  readonly cueIn: GainNode;
  private hp: { cueStereo: GainNode; masterStereo: GainNode; cueSplit: GainNode; masterSplit: GainNode; level: GainNode };

  constructor(readonly ctx: AudioContext, inputs: Record<Ch, AudioNode>) {
    this.masterIn = ctx.createGain();
    this.master = ctx.createGain();
    this.masterIn.connect(this.master);
    this.duck = ctx.createGain();
    this.micIn = ctx.createGain();
    this.master.connect(this.duck);
    const cueBus = ctx.createGain();
    this.cueIn = cueBus;
    const make = (ch: Ch) => {
      const trim = ctx.createGain();
      const low = ctx.createBiquadFilter(); low.type = "lowshelf"; low.frequency.value = 200;
      const mid = ctx.createBiquadFilter(); mid.type = "peaking"; mid.frequency.value = 1000; mid.Q.value = 0.7;
      const hi = ctx.createBiquadFilter(); hi.type = "highshelf"; hi.frequency.value = 4000;
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 22000;
      const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 10;
      const post = ctx.createGain(); // after the channel's effects
      const pfl = ctx.createGain(); pfl.gain.value = 0;
      const fader = ctx.createGain();
      const x = ctx.createGain();
      const meter = ctx.createAnalyser(); meter.fftSize = 1024;
      inputs[ch].connect(trim).connect(low).connect(mid).connect(hi).connect(lp).connect(hp);
      hp.connect(post); // until effects are plugged in
      post.connect(pfl).connect(cueBus); // CUE: after EQ, filter and effects, before the fader
      post.connect(fader);
      fader.connect(meter);
      fader.connect(x).connect(this.masterIn);
      return { trim, low, mid, hi, lp, hp, post, pfl, fader, x, meter };
    };
    this.nodes = { a: make("a"), b: make("b") };

    // Headphones: stereo (cue and master blended in both ears) or mono split.
    const level = ctx.createGain();
    const cueStereo = ctx.createGain(), masterStereo = ctx.createGain();
    cueBus.connect(cueStereo).connect(level);
    this.duck.connect(masterStereo).connect(level);
    this.micIn.connect(masterStereo);
    const mono = () => { const g = ctx.createGain(); g.channelCount = 1; g.channelCountMode = "explicit"; g.channelInterpretation = "speakers"; return g; };
    const cueSplit = mono(), masterSplit = mono();
    const merger = ctx.createChannelMerger(2);
    cueBus.connect(cueSplit).connect(merger, 0, 0);
    this.duck.connect(masterSplit).connect(merger, 0, 1);
    this.micIn.connect(masterSplit);
    merger.connect(level);
    // A limiter: fast, hard, just under full scale.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.12;
    level.connect(limiter);
    this.output = limiter;
    this.hp = { cueStereo, masterStereo, cueSplit, masterSplit, level };

    this.apply("a");
    this.apply("b");
    this.applyX();
    this.applyPhones();
  }

  /** Plug effects in on a channel, in this order, after its EQ and filter. */
  insert(ch: Ch, chain: Insert[]): void {
    const n = this.nodes[ch];
    n.hp.disconnect();
    wire(n.hp, chain, n.post);
  }

  /** Plug effects in on a channel after its fader and the crossfader (BEAT FX: tails ring out). */
  insertPost(ch: Ch, chain: Insert[]): void {
    const n = this.nodes[ch];
    n.x.disconnect();
    wire(n.x, chain, this.masterIn);
  }

  /** A channel's sound before its fader (after its EQ, filter and channel effects): what CUE hears. */
  preFader(ch: Ch): AudioNode {
    return this.nodes[ch].post;
  }

  /** Plug effects in on the master, after the crossfader and the sampler. */
  insertMaster(chain: Insert[]): void {
    this.masterIn.disconnect();
    wire(this.masterIn, chain, this.master);
  }

  /** The track on this channel measured `lufs` (unknown: no change): play it at TARGET_LUFS. */
  setLoudness(ch: Ch, lufs: number | null | undefined): void {
    const db = typeof lufs === "number" && isFinite(lufs) && lufs > -60 ? clamp(TARGET_LUFS - lufs, -12, 6) : 0;
    this.autoGain[ch] = Math.round(db * 10) / 10;
    this.nodes[ch].trim.gain.setTargetAtTime(Math.pow(10, db / 20), this.ctx.currentTime, 0.05);
  }

  set(ch: Ch, key: keyof ChannelState, value: number): void {
    this.state[ch][key] = key === "fader" ? clamp(value, 0, 1) : clamp(value, -1, 1);
    this.apply(ch);
  }

  setX(v: number): void {
    this.xfader = clamp(v, -1, 1);
    this.applyX();
  }

  setXCurve(v: number): void {
    this.xCurve = clamp(v, 0, 1);
    this.applyX();
  }

  /** The channel's CUE button: send it to the headphones. */
  toggleCue(ch: Ch): void {
    this.cue[ch] = !this.cue[ch];
    this.nodes[ch].pfl.gain.setTargetAtTime(this.cue[ch] ? 1 : 0, this.ctx.currentTime, 0.005);
  }

  setPhones(key: "mix" | "level", v: number): void {
    this.phones[key] = clamp(v, -1, 1);
    this.applyPhones();
  }

  toggleSplit(): void {
    this.phones.split = !this.phones.split;
    this.applyPhones();
  }

  /** A deck is heard when its channel is up and the crossfader isn't all the way to the other side. */
  onAir(ch: Ch): boolean {
    return this.state[ch].fader > 0.02 && this.xGain(ch) > 0.02;
  }

  /** How loud a channel is in the master, 0..1 (its fader and the crossfader). */
  audible(ch: Ch): number {
    return Math.pow(this.state[ch].fader, 2) * this.xGain(ch);
  }

  /** 0..1 peak level after the channel fader. */
  level(ch: Ch): number {
    const m = this.nodes[ch].meter;
    const buf = new Float32Array(m.fftSize);
    m.getFloatTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v));
    return Math.min(1, peak);
  }

  private apply(ch: Ch): void {
    const s = this.state[ch], n = this.nodes[ch], t = this.ctx.currentTime;
    // Down to -26 dB at the bottom of the knob (a kill), +6 dB at the top.
    const db = (v: number) => (v < 0 ? v * 26 : v * 6);
    n.low.gain.setTargetAtTime(db(s.low), t, 0.01);
    n.mid.gain.setTargetAtTime(db(s.mid), t, 0.01);
    n.hi.gain.setTargetAtTime(db(s.hi), t, 0.01);
    // Filter: one knob, a small dead zone in the middle.
    const f = filterCutoffs(s.filter);
    n.lp.frequency.setTargetAtTime(f.lp, t, 0.01);
    n.hp.frequency.setTargetAtTime(f.hp, t, 0.01);
    this.onChannel?.(ch, s);
    // Faders feel right with a curve, like a real channel fader.
    n.fader.gain.setTargetAtTime(Math.pow(s.fader, 2), t, 0.01);
  }

  private xGain(ch: Ch): number {
    return xfaderGain(ch === "a" ? (1 - this.xfader) / 2 : (1 + this.xfader) / 2, this.xCurve);
  }

  private applyX(): void {
    const t = this.ctx.currentTime;
    for (const ch of ["a", "b"] as Ch[]) this.nodes[ch].x.gain.setTargetAtTime(this.xGain(ch), t, 0.01);
  }

  private applyPhones(): void {
    const t = this.ctx.currentTime, p = this.phones;
    // MIX: both at full in the middle, like the CUE/MASTER knob on a DJM.
    const q = (p.mix + 1) / 2;
    const cue = Math.min(1, Math.cos(q * Math.PI / 2) * Math.SQRT2);
    const master = Math.min(1, Math.sin(q * Math.PI / 2) * Math.SQRT2);
    const h = this.hp;
    h.cueStereo.gain.setTargetAtTime(p.split ? 0 : cue, t, 0.01);
    h.masterStereo.gain.setTargetAtTime(p.split ? 0 : master, t, 0.01);
    h.cueSplit.gain.setTargetAtTime(p.split ? cue : 0, t, 0.01);
    h.masterSplit.gain.setTargetAtTime(p.split ? master : 0, t, 0.01);
    h.level.gain.setTargetAtTime(Math.pow((p.level + 1) / 2, 2) * 1.25, t, 0.01);
  }
}

/**
 * A channel's crossfader gain. `d`: how far the crossfader is from the far end, towards this
 * channel's side (0 at the other side, 1 at its own). Constant power, full in the middle; the
 * curve narrows the fade to the last `w` of the travel (the whole of it smooth, 3% sharp).
 */
export function xfaderGain(d: number, curve: number): number {
  const w = 1 - 0.97 * clamp(curve, 0, 1);
  return Math.min(1, Math.sin(Math.min(1, clamp(d, 0, 1) / w) * Math.PI / 2) * Math.SQRT2);
}

/** The loudness every track is played at: club masters sit around -8 to -10 LUFS. */
export const TARGET_LUFS = -9;

function wire(from: AudioNode, chain: Insert[], to: AudioNode): void {
  let at = from;
  for (const c of chain) { at.connect(c.input); at = c.output; }
  at.connect(to);
}

/** The filter knob (-1 low pass .. 0 off .. +1 high pass): the two cutoffs, with a small dead zone in the middle. */
export function filterCutoffs(filter: number): { lp: number; hp: number } {
  const f = Math.abs(filter) < 0.04 ? 0 : filter;
  return { lp: f < 0 ? 20000 * Math.pow(150 / 20000, -f) : 22000, hp: f > 0 ? 10 * Math.pow(8000 / 10, f) : 10 };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
