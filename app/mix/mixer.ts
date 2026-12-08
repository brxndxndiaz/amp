/**
 * The mixer: per channel a 3-band EQ (with kill), one filter knob (left = low
 * pass, right = high pass), a channel fader and a level meter; then a
 * crossfader into the master. Same layout as a two-channel club mixer.
 */
export type Ch = "a" | "b";

export interface ChannelState {
  hi: number; mid: number; low: number; // -1 (kill) .. 0 (flat) .. +1 (+6 dB)
  filter: number;                        // -1 low pass .. 0 off .. +1 high pass
  fader: number;                         // 0..1
}

export class Mixer {
  readonly master: GainNode;
  readonly state: Record<Ch, ChannelState> = {
    a: { hi: 0, mid: 0, low: 0, filter: 0, fader: 0.8 },
    b: { hi: 0, mid: 0, low: 0, filter: 0, fader: 0.8 },
  };
  /** -1 all A .. +1 all B. */
  xfader = 0;
  private nodes: Record<Ch, { low: BiquadFilterNode; mid: BiquadFilterNode; hi: BiquadFilterNode; lp: BiquadFilterNode; hp: BiquadFilterNode; fader: GainNode; x: GainNode; meter: AnalyserNode }>;

  constructor(readonly ctx: AudioContext, inputs: Record<Ch, AudioNode>) {
    this.master = ctx.createGain();
    const make = (ch: Ch) => {
      const low = ctx.createBiquadFilter(); low.type = "lowshelf"; low.frequency.value = 200;
      const mid = ctx.createBiquadFilter(); mid.type = "peaking"; mid.frequency.value = 1000; mid.Q.value = 0.7;
      const hi = ctx.createBiquadFilter(); hi.type = "highshelf"; hi.frequency.value = 4000;
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 22000;
      const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 10;
      const fader = ctx.createGain();
      const x = ctx.createGain();
      const meter = ctx.createAnalyser(); meter.fftSize = 1024;
      inputs[ch].connect(low).connect(mid).connect(hi).connect(lp).connect(hp).connect(fader);
      fader.connect(meter);
      fader.connect(x).connect(this.master);
      return { low, mid, hi, lp, hp, fader, x, meter };
    };
    this.nodes = { a: make("a"), b: make("b") };
    this.apply("a");
    this.apply("b");
    this.applyX();
  }

  set(ch: Ch, key: keyof ChannelState, value: number): void {
    this.state[ch][key] = key === "fader" ? clamp(value, 0, 1) : clamp(value, -1, 1);
    this.apply(ch);
  }

  setX(v: number): void {
    this.xfader = clamp(v, -1, 1);
    this.applyX();
  }

  /** A deck is heard when its channel is up and the crossfader isn't all the way to the other side. */
  onAir(ch: Ch): boolean {
    return this.state[ch].fader > 0.02 && this.xGain(ch) > 0.02;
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
    const f = Math.abs(s.filter) < 0.04 ? 0 : s.filter;
    n.lp.frequency.setTargetAtTime(f < 0 ? 20000 * Math.pow(150 / 20000, -f) : 22000, t, 0.01);
    n.hp.frequency.setTargetAtTime(f > 0 ? 10 * Math.pow(8000 / 10, f) : 10, t, 0.01);
    // Faders feel right with a curve, like a real channel fader.
    n.fader.gain.setTargetAtTime(Math.pow(s.fader, 2), t, 0.01);
  }

  private xGain(ch: Ch): number {
    // Constant power: both decks at full in the middle.
    const p = (this.xfader + 1) / 2;
    const g = ch === "a" ? Math.cos(p * Math.PI / 2) : Math.sin(p * Math.PI / 2);
    return Math.min(1, g * Math.SQRT2);
  }

  private applyX(): void {
    const t = this.ctx.currentTime;
    for (const ch of ["a", "b"] as Ch[]) this.nodes[ch].x.gain.setTargetAtTime(this.xGain(ch), t, 0.01);
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
