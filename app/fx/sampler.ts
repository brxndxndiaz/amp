/**
 * The sampler: eight slots of short sounds (a horn, a vocal, a drop) that the
 * pads fire, as rekordbox's sampler on a DDJ's SAMPLER pad mode. A pad plays its
 * sound from the start (again, if it's playing); SHIFT and the pad stops it. The
 * sampler plays into the master with its own volume, after the crossfader, so the
 * master Beat FX works on it too.
 *
 * Sounds are files you choose; in a room each goes up to the crate (marked as a
 * sample) so the other DJ and every listener hear the same sound when it fires.
 */
export const SLOTS = 8;
/** Long enough for a vocal phrase; a sampler isn't a deck. */
export const SAMPLE_MAX_SECONDS = 30;
export const SAMPLE_MAX_BYTES = 4 * 1024 * 1024;

export interface Sample {
  name: string;
  buffer: AudioBuffer | null;
  /** In a room: the crate's copy ("c:<id>"), once it's there. */
  ref: string | null;
  /** Your file, so it can go to a room. */
  file?: Blob;
}

export class Sampler {
  readonly output: GainNode;
  readonly slots: (Sample | null)[] = Array(SLOTS).fill(null);
  /** 0..1. */
  volume = 0.8;
  private playing: (AudioBufferSourceNode | null)[] = Array(SLOTS).fill(null);
  private gains: (GainNode | null)[] = Array(SLOTS).fill(null);

  constructor(private ctx: AudioContext) {
    this.output = ctx.createGain();
    this.output.gain.value = curve(this.volume);
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.output.gain.setTargetAtTime(curve(this.volume), this.ctx.currentTime, 0.01);
  }

  /** Decode a file into a slot. Throws why it couldn't. */
  async load(i: number, file: Blob, name: string): Promise<void> {
    if (file.size > SAMPLE_MAX_BYTES) throw new Error("too big for a sample: 4 MB at most");
    const buffer = await this.ctx.decodeAudioData(await file.arrayBuffer());
    if (buffer.duration > SAMPLE_MAX_SECONDS) throw new Error(`too long for a sample: ${SAMPLE_MAX_SECONDS} s at most`);
    this.stop(i);
    this.slots[i] = { name, buffer, ref: null, file };
  }

  /** A slot filled from the room (the other DJ's sample). */
  put(i: number, s: Sample | null): void {
    this.stop(i);
    this.slots[i] = s;
  }

  clear(i: number): void {
    this.put(i, null);
  }

  isPlaying(i: number): boolean {
    return !!this.playing[i];
  }

  /** Fire a slot (from the start, at audio time `at` or now). */
  play(i: number, at = 0): boolean {
    const s = this.slots[i];
    if (!s?.buffer) return false;
    this.stop(i);
    const when = Math.max(this.ctx.currentTime, at);
    const src = this.ctx.createBufferSource();
    src.buffer = s.buffer;
    const g = this.ctx.createGain();
    src.connect(g).connect(this.output);
    src.start(when);
    src.onended = () => { if (this.playing[i] === src) { this.playing[i] = null; this.gains[i] = null; this.onEnd?.(i); } };
    this.playing[i] = src;
    this.gains[i] = g;
    return true;
  }

  /** Stop a slot (a short fade, no click). */
  stop(i: number): void {
    const src = this.playing[i], g = this.gains[i];
    if (!src || !g) return;
    const t = this.ctx.currentTime;
    g.gain.setTargetAtTime(0, t, 0.006);
    src.onended = null;
    try { src.stop(t + 0.04); } catch { /* already stopped */ }
    this.playing[i] = null;
    this.gains[i] = null;
  }

  /** A slot finished playing by itself. */
  onEnd: ((i: number) => void) | null = null;
}

/** The volume knob feels right with a curve, like a channel fader. */
const curve = (v: number) => v * v * 1.2;
