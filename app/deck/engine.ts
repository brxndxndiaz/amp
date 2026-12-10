/**
 * One deck: a decoded track played through Web Audio, with the controls of a
 * CDJ. Playback is an AudioBufferSourceNode started at an offset; every change
 * of position or direction starts a fresh one, with a 4 ms fade so nothing
 * clicks. Loops use the node's own loopStart/loopEnd, so they are sample
 * accurate. Scratching backwards plays a reversed copy of the track.
 *
 * Position is tracked from an anchor: the track position `anchorPos` at audio
 * time `anchorAt`, moving at `speed` seconds of track per second (negative
 * when going backwards, 0 when held still).
 */
import { cleanMarks, noMarks, type Marks } from "../analysis/marks";

export interface Grid {
  bpm: number;
  /** Time of the first beat, seconds. */
  first: number;
  /** Which beat index (0..3, counted from `first`) is the "1" of a bar. */
  downbeat: number;
}

export interface Loop {
  start: number;
  end: number;
  beats: number;
}

const FADE = 0.004;
/** Hot cues per deck: the eight pads of a DDJ or CDJ. */
/** Two pages of eight pads. */
export const HOT_CUES = 16;
const noCues = () => Array<number | null>(HOT_CUES).fill(null);

/** A hot cue's colour and name, and, for a saved loop, where the loop ends. */
export interface HotMeta { color?: string; label?: string; end?: number }
/** Each pad's colour until it's given another (pads 9–16 repeat 1–8). */
export const HOT_COLORS = ["#F2B544", "#3FC0E0", "#9B7CF2", "#E8483D", "#36C98A", "#F27FB2", "#4D7CFF", "#FF7A3D"];
const noMeta = () => Array<HotMeta | null>(HOT_CUES).fill(null);
/** A hot cue's record, cleaned of anything that isn't a colour, a short name or a loop end after its start. */
export function cleanMeta(m: unknown, at: number | null): HotMeta | null {
  if (!m || typeof m !== "object" || at === null) return null;
  const x = m as Record<string, unknown>, out: HotMeta = {};
  if (typeof x.color === "string" && /^#[0-9a-f]{6}$/i.test(x.color)) out.color = x.color;
  if (typeof x.label === "string" && x.label.trim()) out.label = x.label.trim().slice(0, 24);
  if (typeof x.end === "number" && isFinite(x.end) && x.end > at + 0.005) out.end = x.end;
  return out;
}
/** Seconds of track per platter turn: a record at 33 1/3 rpm. */
export const SECONDS_PER_TURN = 1.8;
/** CDJs search in frames of 1/75 s, as on a CD. */
export const FRAMES_PER_SECOND = 75;

/** Signalsmith Stretch's node (public/stretch.mjs, MIT): shifts pitch in real time. */
type Stretch = AudioWorkletNode & {
  schedule(o: { semitones?: number; output?: number; active?: boolean }): Promise<unknown>;
  start(when?: number): Promise<unknown>;
  latency(): Promise<number>;
  configure(o: { blockMs?: number; intervalMs?: number }): Promise<unknown>;
};
type StretchFactory = (ctx: BaseAudioContext, o?: AudioWorkletNodeOptions) => Promise<Stretch>;
let factory: Promise<StretchFactory> | null = null;
function stretchFactory(): Promise<StretchFactory> {
  // Loaded only when a deck needs it, and kept out of the bundle: it builds its own worklet from its source.
  const url = "/stretch.mjs";
  return (factory ??= import(/* @vite-ignore */ url).then((m: { default: StretchFactory }) => m.default));
}

/**
 * The audio clock at the speakers, for drawing. The audio clock moves in steps
 * (one audio block at a time), so the drawing runs on the screen's clock
 * (performance.now) plus an offset to the audio clock. The offset follows the
 * top of the steps (each step lands late, never early) and eases down only
 * slowly, so the picture moves at an even speed; a real jump snaps it.
 */
const clocks = new WeakMap<BaseAudioContext, number>();
function displayTime(ctx: AudioContext): number {
  const now = performance.now() / 1000;
  const target = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0);
  if (ctx.state !== "running") { clocks.delete(ctx); return target; }
  const seen = target - now;
  let off = clocks.get(ctx);
  if (off === undefined || Math.abs(seen - off) > 0.05) off = seen;
  else off += (seen - off) * (seen > off ? 0.15 : 0.01);
  clocks.set(ctx, off);
  return now + off;
}

export class Deck {
  readonly out: GainNode;
  buf: AudioBuffer | null = null;
  /** The buffer backwards, for scratching back: built after the track is in, a slice at a time. */
  private revBuf: AudioBuffer | null = null;
  private revJob = 0;
  /** The track's real length: a deck can start on the first part of a track while the rest decodes. */
  private fullDuration = 0;
  /** Playing ran past the decoded part: carries on when the rest arrives. */
  private stalled = false;
  grid: Grid | null = null;

  private src: AudioBufferSourceNode | null = null;
  /**
   * MASTER TEMPO (key lock), as on a CDJ: the tempo fader, SYNC and the jog's
   * nudge change the speed but not the key. The source still plays faster or
   * slower (so position, loops and sync stay sample-exact); a pitch shifter after
   * it takes the pitch back by the same amount. The shifter needs a moment of
   * audio to work on, so the source runs that far ahead and what you hear is
   * still exactly where the deck says it is. Scratching and playing backwards
   * skip it: a record changes pitch with speed.
   */
  masterTempo = false;
  private mt: Stretch | null = null;
  private mtLatency = 0;
  private srcLocked = false;
  private srcGain: GainNode | null = null;
  private srcReversed = false;
  private anchorAt = 0;
  private anchorPos = 0;
  private speed = 0;

  playing = false;
  /** Tempo fader, percent. */
  pitch = 0;
  /** The tempo fader's range, ± percent, as on a CDJ (8, 16, or WIDE 50). */
  tempoRange = 8;
  /** Jog bend, as a fraction of the speed (0.1 = 10% faster for now). */
  private bend = 0;
  cue = 0;
  hotCues: (number | null)[] = noCues();
  /** Each hot cue's colour, name and (a saved loop) end. */
  hotMeta: (HotMeta | null)[] = noMeta();
  /** INTRO START / END, OUTRO START / END (app/analysis/marks.ts): guessed, or set by hand (`marksSet`). */
  marks: Marks = noMarks();
  marksSet = false;
  /** KEY SHIFT: semitones up or down (to 10 cents), whatever the tempo (through the same pitch shifter as MASTER TEMPO). */
  keyShift = 0;
  loop: Loop | null = null;
  /** REV: the track plays backwards. */
  reverse = false;
  /** CENSOR held: backwards, and where the track would be, to go back to on letting go. */
  private censor: { pos: number; at: number; speed: number } | null = null;
  /** QUANTIZE: cues and loop points land on the beat (on by default, as on a CDJ). */
  quantize = true;
  /**
   * SLIP: while a loop plays or the platter is scratched, the track carries on
   * underneath; let go and it plays on from where it would have been.
   */
  slip = false;
  /** LOOP IN pressed: where the next LOOP OUT's loop starts. */
  loopIn: number | null = null;
  /** The last loop, for RELOOP. */
  lastLoop: Loop | null = null;
  /** Where the track would be (SLIP): a position at an audio time, moving at a speed. */
  private shadow: { pos: number; at: number; speed: number } | null = null;

  /** CUE held while paused at the cue point: plays until let go. */
  private previewing = false;
  /** PLAY pressed during a preview: keep playing when CUE is let go. */
  private previewKept = false;
  private scratching = false;
  /** The motion before the last anchor: start time, position there, speed. */
  private prev: { pos: number; at: number; speed: number } | null = null;
  /** Following another phone and catching up: the speed it really plays at. */
  private slewBase: number | null = null;
  private wasPlaying = false;

  onChange: () => void = () => {};
  /** Every change of position or speed, including jog moves (a room publishes these). */
  onMotion: () => void = () => {};

  constructor(readonly ctx: AudioContext) {
    this.out = ctx.createGain();
  }

  get duration(): number {
    return this.buf ? Math.max(this.fullDuration, this.buf.duration) : 0;
  }

  /** How fast the deck is moving right now, in seconds of track per second (0 held, negative backwards). */
  get motion(): number {
    return this.slewBase ?? this.speed;
  }

  /** True while CUE is held to preview or the platter is being scratched. */
  get busy(): boolean {
    return this.previewing || this.scratching;
  }

  /**
   * Follow a deck driven from another phone: take its settings and move to
   * where it is now. Restarts the source only when the speed or loop changed
   * or the position is more than 20 ms off. Smaller gaps (3–20 ms) close by
   * playing up to 1% faster or slower for a moment, so they are neither heard
   * as a jump nor left as a flam between the decks.
   */
  follow(f: { pos: number; speed: number; playing: boolean; pitch: number; cue: number; hot: (number | null)[]; hm?: (HotMeta | null)[]; mk?: Marks; loop: Loop | null; key?: number }): void {
    if (!this.buf) return;
    this.pitch = Math.max(-50, Math.min(50, f.pitch));
    while (Math.abs(this.pitch) > this.tempoRange && this.tempoRange < 50) this.tempoRange = this.tempoRange === 8 ? 16 : 50;
    this.bend = 0;
    this.cue = f.cue;
    this.hotCues = noCues().map((_, i) => (typeof f.hot[i] === "number" ? f.hot[i] : null));
    this.hotMeta = noMeta().map((_, i) => cleanMeta(f.hm?.[i], this.hotCues[i]));
    if (f.mk) { this.marks = cleanMarks(f.mk, this.duration); this.marksSet = true; }
    if (typeof f.key === "number" && f.key !== this.keyShift) void this.setKeyShift(f.key);
    this.previewing = false;
    this.scratching = false;
    const loopChanged = (this.loop?.start ?? -1) !== (f.loop?.start ?? -1) || (this.loop?.end ?? -1) !== (f.loop?.end ?? -1);
    this.loop = f.loop ? { ...f.loop } : null;
    this.playing = f.playing;
    // f.pos is where the deck should be heard now; scheduling runs `lead` ahead of that.
    const pos = Math.max(0, Math.min(this.duration, f.pos));
    const ahead = pos - this.heardPosition(); // positive: this phone is behind
    const now = this.position();
    const base = this.slewBase ?? this.speed;
    if (loopChanged || Math.abs(base - f.speed) > 1e-4 || Math.abs(ahead) > 0.02 || (f.speed !== 0 && !this.src)) {
      this.run(Math.max(0, Math.min(this.duration, pos + this.lead() * f.speed)), f.speed);
    } else if (f.speed > 0 && this.src && !this.srcReversed && Math.abs(ahead) > 0.003) {
      const nudged = f.speed * (1 + Math.max(-0.01, Math.min(0.01, ahead)));
      this.anchor(now, nudged);
      this.slewBase = f.speed; // after anchor(), which clears it
      this.src.playbackRate.setValueAtTime(nudged, this.ctx.currentTime);
      if (this.srcLocked) this.lockPitch(nudged);
    } else if (this.slewBase !== null && this.src) {
      this.anchor(now, f.speed);
      this.src.playbackRate.setValueAtTime(Math.abs(f.speed) || 0.0001, this.ctx.currentTime);
      if (this.srcLocked) this.lockPitch(f.speed);
    }
    this.onChange();
  }

  /** Speed the tempo fader sets, without the jog's nudge (drawing uses it, so a nudge doesn't rescale the screen). */
  get tempoRate(): number {
    return 1 + this.pitch / 100;
  }

  /** Speed the fader and jog ask for, 1 = original tempo. */
  get rate(): number {
    return (1 + this.pitch / 100) * (1 + this.bend);
  }

  /** Speed with direction: backwards while REV (or CENSOR) is on. */
  get velocity(): number {
    return this.reverse ? -this.rate : this.rate;
  }

  get beatLength(): number {
    return this.grid ? 60 / this.grid.bpm : 0;
  }

  /**
   * Put a track on the deck. `fullDuration` is its real length when `buffer` is
   * only its first part (decoding the whole file takes seconds): the deck plays
   * the part, and `complete()` swaps in the whole track without a jump.
   */
  load(buffer: AudioBuffer, grid: Grid | null, fullDuration = buffer.duration): void {
    this.stopSource();
    this.buf = buffer;
    this.fullDuration = fullDuration;
    this.stalled = false;
    this.buildReversed();
    this.grid = grid;
    this.playing = false;
    this.previewing = false;
    this.loop = null;
    this.loopIn = null;
    this.lastLoop = null;
    this.shadow = null;
    this.reverse = false;
    this.censor = null;
    this.hotCues = noCues();
    this.hotMeta = noMeta();
    this.marks = noMarks();
    this.marksSet = false;
    this.cue = grid ? grid.first : 0;
    this.anchor(this.cue, 0);
    this.onChange();
  }

  /** Is only the first part of the track decoded yet? */
  get partial(): boolean {
    return !!this.buf && this.buf.duration < this.fullDuration - 0.05;
  }

  /**
   * More of the track has decoded (`final`: all of it): swap it in where the deck
   * is, as it is.
   */
  complete(buffer: AudioBuffer, final = true): void {
    if (!this.buf || buffer.duration + 0.05 < this.buf.duration) return;
    const pos = this.position();
    const wasStalled = this.stalled;
    this.buf = buffer;
    this.fullDuration = final ? buffer.duration : Math.max(this.fullDuration, buffer.duration);
    this.stalled = false;
    this.buildReversed();
    if (wasStalled) this.run(pos, this.playing ? this.velocity : 0);
    else if (this.src && this.speed !== 0) this.run(pos, this.speed);
    this.onChange();
  }

  /** Reverse the buffer in slices between frames, so loading never stalls the page. */
  private buildReversed(): void {
    const buf = this.buf;
    const job = ++this.revJob;
    this.revBuf = null;
    if (!buf) return;
    const out = this.ctx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
    const n = buf.length, STEP = 1 << 19;
    let done = 0;
    const step = () => {
      if (job !== this.revJob) return;
      const end = Math.min(n, done + STEP);
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const src = buf.getChannelData(c), dst = out.getChannelData(c);
        for (let i = done; i < end; i++) dst[i] = src[n - 1 - i];
      }
      done = end;
      if (done < n) setTimeout(step, 0);
      else this.revBuf = out;
    };
    setTimeout(step, 0);
  }

  /** The reversed buffer, built now if a scratch needs it before the slices finished. */
  private get rev(): AudioBuffer | null {
    if (!this.revBuf && this.buf) { this.revJob++; this.revBuf = reversed(this.ctx, this.buf); }
    return this.revBuf;
  }

  setGrid(grid: Grid | null): void {
    this.grid = grid;
    if (grid && this.cue === 0 && !this.playing) {
      this.cue = grid.first;
      this.anchor(this.cue, 0);
    }
    this.onChange();
  }

  /**
   * The audio time being heard right now, mapped exactly to this page's clock
   * (getOutputTimestamp pairs the two). currentTime moves in coarse steps and
   * runs ahead of the speaker by the output latency; this is neither, so two
   * phones that compare decks by it agree to the millisecond on what is heard.
   */
  heardTime(): number {
    const ts = typeof this.ctx.getOutputTimestamp === "function" ? this.ctx.getOutputTimestamp() : null;
    if (ts && (ts.contextTime ?? 0) > 0 && (ts.performanceTime ?? 0) > 0) {
      const t = ts.contextTime! + (performance.now() - ts.performanceTime!) / 1000;
      // Never ahead of what is scheduled, never stale by more than half a second.
      if (t <= this.ctx.currentTime + 0.01 && t > this.ctx.currentTime - 0.5) return t;
    }
    return this.ctx.currentTime - (this.ctx.outputLatency || 0);
  }

  /** Where the deck is as heard now: what a room publishes and follows. */
  heardPosition(): number {
    return this.positionAt(this.heardTime());
  }

  /**
   * The motion the deck is in now, given as a position at the heard time: what a
   * room publishes. Just after a jump or a speed change, what is heard is still the
   * motion before it (heardPosition), but the other phones must follow the motion
   * that is coming; extrapolating the old one would send them back to it.
   */
  motionPosition(): number {
    let pos = this.anchorPos + (this.heardTime() - this.anchorAt) * this.speed;
    if (this.loop && this.speed > 0 && pos >= this.loop.end) {
      const len = this.loop.end - this.loop.start;
      pos = this.loop.start + ((pos - this.loop.start) % len);
    }
    return Math.max(0, Math.min(this.duration, pos));
  }

  /** How far scheduling runs ahead of hearing, in seconds of audio time. */
  lead(): number {
    return Math.max(0, this.ctx.currentTime - this.heardTime());
  }

  /**
   * Where the deck is for drawing: at the moment the speakers play, read from
   * the output timestamp and carried forward with the screen's own clock. The
   * audio clock alone moves in uneven steps (every 3–10 ms, by audio block), so a
   * waveform drawn from it stutters even when the sound is perfectly smooth.
   */
  displayPosition(): number {
    return this.positionAt(displayTime(this.ctx));
  }

  /** Where the deck is now, in seconds of track (at the audio clock, what is being scheduled). */
  position(): number {
    return this.positionAt(this.ctx.currentTime);
  }

  private positionAt(t: number): number {
    // Heard time lags scheduling: just after a change, what is heard is still the motion before it.
    if (t < this.anchorAt && this.prev && t >= this.prev.at) {
      return Math.max(0, Math.min(this.duration, this.prev.pos + (t - this.prev.at) * this.prev.speed));
    }
    let pos = this.anchorPos + (t - this.anchorAt) * this.speed;
    if (this.loop && this.speed > 0 && pos >= this.loop.end) {
      const len = this.loop.end - this.loop.start;
      pos = this.loop.start + ((pos - this.loop.start) % len);
    }
    return Math.max(0, Math.min(this.duration, pos));
  }

  // ---------- transport ----------

  playPause(): void {
    if (!this.buf) return;
    if (this.previewing) {
      // CDJ: PLAY during a CUE preview keeps it playing after CUE is let go.
      this.previewKept = true;
      this.playing = true;
      this.onChange();
      return;
    }
    this.playing = !this.playing;
    if (this.shadow) this.shadow = { pos: this.slipPosition()!, at: this.ctx.currentTime, speed: this.playing ? this.velocity : 0 };
    this.run(this.position(), this.playing ? this.velocity : 0);
    this.onChange();
  }

  cueDown(): void {
    if (!this.buf) return;
    const pos = this.position();
    if (this.playing) {
      // Back to the cue point and stop.
      this.playing = false;
      this.run(this.cue, 0);
    } else if (Math.abs(pos - this.cue) < 0.02) {
      // Paused on the cue point: play for as long as CUE is held.
      this.previewing = true;
      this.previewKept = false;
      this.run(this.cue, this.rate);
    } else {
      // Paused anywhere else: this is the new cue point.
      this.cue = this.snap(pos);
      this.run(this.cue, 0);
    }
    this.onChange();
  }

  cueUp(): void {
    if (!this.previewing) return;
    this.previewing = false;
    if (!this.previewKept) {
      this.playing = false;
      this.run(this.cue, 0);
    }
    this.onChange();
  }

  /**
   * A hot cue pad: an empty one is set here (with a loop playing, it saves the loop);
   * a set one jumps to its point, or for a saved loop, plays the loop.
   */
  hotCue(i: number): void {
    if (!this.buf || i < 0 || i >= HOT_CUES) return;
    const at = this.hotCues[i];
    if (at === null) {
      const l = this.loop;
      this.hotCues[i] = l ? l.start : this.snap(this.position());
      this.hotMeta[i] = { color: HOT_COLORS[i % 8], ...(l ? { end: l.end } : {}) };
    } else {
      const end = this.hotMeta[i]?.end;
      if (end && end > at) {
        this.startSlip();
        this.loop = { start: at, end, beats: this.grid ? Math.round(((end - at) / this.beatLength) * 1000) / 1000 : 0 };
        this.lastLoop = this.loop;
        this.reverse = false;
      }
      this.run(at, this.playing ? this.velocity : 0);
    }
    this.onChange();
  }

  clearHotCue(i: number): void {
    this.hotCues[i] = null;
    this.hotMeta[i] = null;
    this.onChange();
  }

  /**
   * An INTRO/OUTRO pad, as Mixxx has them: not set, it's set here (on the beat with
   * QUANTIZE); set, the deck jumps there.
   */
  markPad(k: keyof Marks): void {
    if (!this.buf) return;
    const at = this.marks[k];
    if (at === null) { this.marks = { ...this.marks, [k]: this.snap(this.position()) }; this.marksSet = true; }
    else this.run(at, this.playing ? this.velocity : 0);
    this.onChange();
  }

  clearMark(k: keyof Marks): void {
    this.marks = { ...this.marks, [k]: null };
    this.marksSet = true;
    this.onChange();
  }

  /** The guessed marks (from the analysis), unless some were set by hand. */
  guessedMarks(m: Marks, force = false): void {
    if (this.marksSet && !force) return;
    this.marks = m;
    this.marksSet = false;
    this.onChange();
  }

  /** A hot cue's colour or name. */
  editHotCue(i: number, change: { color?: string; label?: string }): void {
    if (this.hotCues[i] === null) return;
    this.hotMeta[i] = cleanMeta({ ...this.hotMeta[i], ...change }, this.hotCues[i]);
    this.onChange();
  }

  /** Move to `pos` and carry on as before (playing or not): sync uses this. */
  jump(pos: number): void {
    if (!this.buf) return;
    this.run(Math.max(0, Math.min(this.duration, pos)), this.playing ? this.velocity : 0);
    this.onChange();
  }

  /**
   * CDJ frame search: the jog while paused moves in whole frames (1/75 s) and
   * each step is heard for a moment, so the kick can be found by ear.
   */
  frameSearch(frames: number): void {
    if (!this.buf || this.playing || this.previewing || !frames) return;
    const pos = Math.max(0, Math.min(this.duration, (Math.round(this.position() * FRAMES_PER_SECOND) + frames) / FRAMES_PER_SECOND));
    this.run(pos, 0);
    this.blip(pos);
    this.onChange();
  }

  private lastBlip = 0;
  /** A short slice of audio at `pos`, for frame search. */
  private blip(pos: number): void {
    const now = this.ctx.currentTime;
    if (!this.buf || now - this.lastBlip < 0.035) return;
    this.lastBlip = now;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buf;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(1, now + 0.003);
    g.gain.setValueAtTime(1, now + 0.045);
    g.gain.linearRampToValueAtTime(0, now + 0.06);
    src.connect(g).connect(this.out);
    src.start(now, Math.min(this.duration - 0.001, pos));
    src.stop(now + 0.065);
  }

  /** The pitch shifter, loaded the first time MASTER TEMPO or KEY SHIFT needs it. False where there's no AudioWorklet. */
  private async shifter(): Promise<boolean> {
    if (this.mt) return true;
    try {
      const make = await stretchFactory();
      const node = await make(this.ctx, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
      await node.configure({ blockMs: 70, intervalMs: 15 });
      await node.start();
      this.mtLatency = await node.latency();
      node.connect(this.out);
      this.mt = node;
      return true;
    } catch {
      return false;
    }
  }

  /** MASTER TEMPO on or off. Resolves once the pitch shifter is ready (the first time it loads). */
  async setMasterTempo(on: boolean): Promise<void> {
    if (on && !(await this.shifter())) on = false; // no AudioWorklet here: plain tempo, as before
    if (on === this.masterTempo) return;
    this.masterTempo = on;
    this.restartSound();
    this.onChange();
  }

  /** KEY SHIFT: the key up or down by semitones (-12..12, in steps of 10 cents), the tempo as it is. */
  async setKeyShift(semitones: number): Promise<void> {
    const k = Math.max(-12, Math.min(12, Math.round(semitones * 10) / 10));
    if (k !== 0 && !(await this.shifter())) return;
    if (k === this.keyShift) return;
    const wasRouted = this.shifted;
    this.keyShift = k;
    if (wasRouted !== this.shifted) this.restartSound();
    else if (this.srcLocked) this.lockPitch(this.speed);
    this.onChange();
  }

  /**
   * How far the key is from the track's own, in semitones, as heard: the KEY SHIFT, plus
   * the tempo's pitch change when MASTER TEMPO is off.
   */
  get keyOffset(): number {
    const tempo = this.masterTempo ? 0 : 12 * Math.log2(Math.max(0.05, this.rate));
    return this.keyShift + tempo;
  }

  /** Does the sound go through the pitch shifter (MASTER TEMPO or a KEY SHIFT)? */
  private get shifted(): boolean {
    return !!this.mt && (this.masterTempo || this.keyShift !== 0);
  }

  /** Start the sound again where it is (to go through the pitch shifter, or not). */
  private restartSound(): void {
    if (this.src && !this.scratching && (this.playing || this.previewing)) this.run(this.position(), this.speed);
  }

  /** Semitones for playing at `speed`: MASTER TEMPO undoes the speed's pitch change, KEY SHIFT adds its own. */
  private lockPitch(speed: number): void {
    if (!this.mt) return;
    const undo = this.masterTempo ? -12 * Math.log2(Math.max(0.05, Math.abs(speed))) : 0;
    void this.mt.schedule({ semitones: undo + this.keyShift });
  }

  /** Move while paused, as with needle search on the waveform strip. */
  seek(pos: number): void {
    if (!this.buf || this.playing) return;
    this.run(Math.max(0, Math.min(this.duration, pos)), 0);
    this.onChange();
  }

  setPitch(percent: number): void {
    this.pitch = Math.max(-this.tempoRange, Math.min(this.tempoRange, percent));
    this.retime();
    this.onChange();
  }

  /** Jog ring while playing: bend the speed for as long as it turns. */
  setBend(fraction: number): void {
    this.bend = Math.max(-0.5, Math.min(0.5, fraction));
    this.retime();
  }

  /**
   * BEAT JUMP: move by whole beats (or fractions), forward or back, on the grid.
   * A loop that's playing moves with it, as on a CDJ.
   */
  beatJump(beats: number): void {
    if (!this.buf || !this.grid) return;
    const d = beats * this.beatLength;
    if (this.loop) {
      const start = Math.max(0, this.loop.start + d);
      this.loop = { ...this.loop, start, end: Math.min(this.duration, start + (this.loop.end - this.loop.start)) };
    }
    this.jump(this.position() + d);
  }

  // ---------- loops ----------

  toggleLoop(beats: number): void {
    if (!this.buf || !this.grid) return;
    if (this.loop && this.loop.beats === beats) { this.exitLoop(); return; }
    const pos = this.position();
    const start = this.loop ? this.loop.start : this.quantize ? this.beatAtOrBefore(pos) : pos;
    this.setLoop({ start, end: Math.min(this.duration, start + beats * this.beatLength), beats }, pos);
  }

  /** REV: play backwards (or forwards again) from here. */
  setReverse(on: boolean): void {
    if (!this.buf || on === this.reverse) return;
    this.reverse = on;
    if (on && this.loop) { this.loop = null; if (this.src && !this.srcReversed) this.src.loop = false; }
    if (this.playing && !this.scratching) this.run(this.position(), this.velocity);
    this.onChange();
  }

  /**
   * CENSOR: backwards for as long as it's held; let go and the track plays on from where
   * it would have been (as with SLIP, whatever SLIP says).
   */
  censorDown(): void {
    if (!this.buf || !this.playing || this.censor) return;
    this.censor = { pos: this.position(), at: this.ctx.currentTime, speed: this.rate };
    this.setReverse(true);
  }

  censorUp(): void {
    const c = this.censor;
    if (!c) return;
    this.censor = null;
    this.reverse = false;
    const pos = Math.max(0, Math.min(this.duration, c.pos + (this.ctx.currentTime - c.at) * c.speed));
    this.run(pos, this.playing ? this.rate : 0);
    this.onChange();
  }

  get censoring(): boolean {
    return !!this.censor;
  }

  /** LOOP IN: the loop's start, here (on the beat with QUANTIZE). */
  setLoopIn(): void {
    if (!this.buf) return;
    this.loopIn = this.snap(this.position());
    this.onChange();
  }

  /** LOOP OUT: loop from LOOP IN to here; with a loop playing, leave it. */
  setLoopOut(): void {
    if (!this.buf) return;
    if (this.loop) { this.exitLoop(); return; }
    const start = this.loopIn;
    if (start === null) return;
    const pos = this.position();
    let end = this.snap(pos);
    if (end <= start + 0.01) end = start + (this.grid ? this.beatLength : 0.5);
    this.setLoop({ start, end: Math.min(this.duration, end), beats: this.grid ? Math.round(((end - start) / this.beatLength) * 1000) / 1000 : 0 }, pos);
  }

  /** RELOOP/EXIT: leave the loop playing, or go back into the last one. */
  reloop(): void {
    if (!this.buf) return;
    if (this.loop) { this.exitLoop(); return; }
    const l = this.lastLoop;
    if (!l) return;
    this.startSlip();
    this.loop = { ...l };
    this.run(l.start, this.playing ? this.velocity : 0);
    this.onChange();
  }

  /** ½× or 2×: the playing loop, half or twice as long, from the same start (1/32 to 64 beats). */
  scaleLoop(factor: 0.5 | 2): void {
    const l = this.loop;
    if (!l) return;
    const beats = l.beats ? l.beats * factor : 0;
    if (beats && (beats < 1 / 32 - 1e-9 || beats > 64 + 1e-9)) return;
    const len = (l.end - l.start) * factor;
    if (len < 0.005) return;
    const pos = this.position();
    this.loop = { start: l.start, end: Math.min(this.duration, l.start + len), beats };
    this.lastLoop = this.loop;
    if (pos >= this.loop.end) this.run(l.start + ((pos - l.start) % len), this.speed);
    else { this.anchor(pos, this.speed); if (this.src && !this.srcReversed) { this.src.loopStart = this.loop.start; this.src.loopEnd = this.loop.end; } }
    this.onChange();
  }

  /** Leave the loop: the track plays on (with SLIP, from where it would have been). */
  exitLoop(): void {
    if (!this.loop) return;
    this.loop = null;
    if (this.src && !this.srcReversed) this.src.loop = false;
    if (!this.endSlip()) this.anchor(this.position(), this.speed);
    this.onChange();
  }

  setQuantize(on: boolean): void { this.quantize = on; this.onChange(); }

  setSlip(on: boolean): void {
    this.slip = on;
    if (!on) this.shadow = null;
    this.onChange();
  }

  private setLoop(loop: Loop, pos: number): void {
    this.startSlip();
    this.loop = loop;
    this.lastLoop = loop;
    // Re-anchor at the true position, then let the source wrap on its own.
    this.anchor(pos, this.speed);
    if (this.src && !this.srcReversed) {
      this.src.loopStart = loop.start;
      this.src.loopEnd = loop.end;
      this.src.loop = true;
      if (pos >= loop.end || pos < loop.start) this.run(loop.start, this.speed);
    } else if (pos >= loop.end || pos < loop.start) {
      this.run(loop.start, this.speed);
    }
    this.onChange();
  }

  /** SLIP: from now, remember where the track would be. */
  private startSlip(): void {
    if (!this.slip || this.shadow || !(this.playing || this.scratching)) return;
    this.shadow = { pos: this.position(), at: this.ctx.currentTime, speed: this.scratching ? (this.wasPlaying ? this.rate : 0) : this.rate };
  }

  /** Where the track would be now, under the loop or the scratch. */
  slipPosition(): number | null {
    const s = this.shadow;
    return s ? Math.max(0, Math.min(this.duration, s.pos + (this.ctx.currentTime - s.at) * s.speed)) : null;
  }

  /** SLIP: carry on from where the track would be. False when there was nothing to return to. */
  private endSlip(): boolean {
    const p = this.slipPosition();
    this.shadow = null;
    if (p === null) return false;
    this.run(p, this.playing ? this.velocity : 0);
    return true;
  }

  // ---------- jog: vinyl scratch ----------

  scratchStart(): void {
    if (!this.buf) return;
    this.scratching = true;
    this.wasPlaying = this.playing;
    if (!this.loop) this.startSlip();
    this.run(this.position(), 0);
  }

  /** Platter speed under the finger, in seconds of track per second. */
  scratchSpeed(v: number): void {
    if (!this.scratching) return;
    const pos = this.position();
    const backwards = v < 0;
    if (backwards !== this.srcReversed || !this.src) {
      this.run(pos, v);
    } else {
      this.anchor(pos, v);
      this.src.playbackRate.setTargetAtTime(Math.max(Math.abs(v), 0.0001), this.ctx.currentTime, 0.008);
    }
  }

  scratchEnd(): void {
    if (!this.scratching) return;
    this.scratching = false;
    this.playing = this.wasPlaying;
    if (this.loop || !this.endSlip()) this.run(this.position(), this.playing ? this.velocity : 0);
    this.onChange();
  }

  // ---------- internals ----------

  /** Nearest beat when there's a grid and QUANTIZE is on: cues land on the beat. */
  private snap(pos: number): number {
    if (!this.grid || !this.quantize) return pos;
    const b = this.beatLength;
    return Math.max(0, this.grid.first + Math.round((pos - this.grid.first) / b) * b);
  }

  private beatAtOrBefore(pos: number): number {
    const b = this.beatLength;
    return Math.max(0, this.grid!.first + Math.floor((pos - this.grid!.first) / b + 1e-6) * b);
  }

  private anchor(pos: number, speed: number): void {
    // The motion until now, in case something asks where the deck was heard a moment ago.
    this.prev = { pos: this.anchorPos, at: this.anchorAt, speed: this.speed };
    this.anchorPos = pos;
    this.anchorAt = this.ctx.currentTime;
    this.speed = speed;
    this.slewBase = null; // any change of motion ends a catch-up
    this.onMotion();
  }

  /** New speed from the fader or the jog, without restarting the source. */
  private retime(): void {
    if (this.shadow && !this.scratching) { const p = this.slipPosition()!; this.shadow = { pos: p, at: this.ctx.currentTime, speed: this.rate }; }
    if (!this.src || this.scratching || !(this.playing || this.previewing)) return;
    const pos = this.position();
    this.anchor(pos, this.velocity);
    this.src.playbackRate.setValueAtTime(this.rate, this.ctx.currentTime);
    if (this.srcLocked) this.lockPitch(this.rate);
  }

  /** Play from `pos` at `speed` (0 holds the deck still). */
  private run(pos: number, speed: number): void {
    this.stopSource();
    this.slewBase = null;
    this.anchor(pos, speed);
    if (!this.buf || speed === 0) return;
    const backwards = speed < 0;
    this.stalled = false;
    if (!backwards && this.partial && pos >= this.buf.duration - 0.001) {
      // Past the decoded part: hold here until the rest arrives (complete()).
      this.stalled = true;
      this.anchor(pos, 0);
      return;
    }
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = backwards ? this.rev : this.buf;
    src.playbackRate.value = Math.abs(speed);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(1, now + FADE);
    const locked = this.shifted && !this.scratching && !backwards;
    src.connect(g).connect(locked ? this.mt! : this.out);
    if (locked) this.lockPitch(speed);
    // Through the pitch shifter, sound comes out mtLatency later: start that much further on.
    let offset = locked ? pos + this.mtLatency * Math.abs(speed) : pos;
    if (backwards) {
      offset = this.buf.duration - pos;
    } else if (this.loop && pos < this.loop.end) {
      src.loopStart = this.loop.start;
      src.loopEnd = this.loop.end;
      src.loop = true;
      const len = this.loop.end - this.loop.start;
      if (offset >= this.loop.end && len > 0) offset = this.loop.start + ((offset - this.loop.start) % len);
    }
    const decoded = this.buf.duration;
    src.start(now, Math.max(0, Math.min(decoded - 0.001, offset)));
    src.onended = () => {
      if (this.src === src && !src.loop && !backwards && this.partial) {
        this.stalled = true;
        this.anchor(Math.min(this.duration, this.position()), 0);
        this.src = null;
        return;
      }
      if (this.src === src && !src.loop) {
        this.playing = false;
        this.anchor(backwards ? 0 : this.duration, 0);
        this.src = null;
        this.onChange();
      }
    };
    this.src = src;
    this.srcGain = g;
    this.srcReversed = backwards;
    this.srcLocked = locked;
  }

  private stopSource(): void {
    const src = this.src;
    const g = this.srcGain;
    if (!src || !g) return;
    const now = this.ctx.currentTime;
    g.gain.cancelScheduledValues(now);
    g.gain.setValueAtTime(g.gain.value, now);
    g.gain.linearRampToValueAtTime(0, now + FADE);
    src.onended = null;
    try {
      src.stop(now + FADE + 0.001);
    } catch {
      /* already stopped */
    }
    this.src = null;
    this.srcGain = null;
  }
}

function reversed(ctx: BaseAudioContext, buf: AudioBuffer): AudioBuffer {
  const out = ctx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const src = buf.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0, n = src.length; i < n; i++) dst[i] = src[n - 1 - i];
  }
  return out;
}
