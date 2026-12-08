/**
 * Turns deck states into sound. A deck state is a snapshot that holds from
 * its time `at` (server clock) until the next one: which track, whether it
 * plays, where in the track it was at `at`, how fast it runs, how loud.
 * From that, any phone can work out every beat of the deck on its own, so
 * states are only sent when a DJ changes something.
 *
 * A mixer listens `delay` ms behind the server clock: 0 for a DJ, who hears
 * their own deck at once and the partner's as soon as it arrives; 1500 for
 * the crowd, so every change has arrived before it is played and every crowd
 * phone plays the same beat at the same moment.
 */

import { serverNow } from "./clock";
import { BASE_BPM, STEPS, TRACKS, play } from "../tracks";

export type DeckId = "a" | "b";

export interface DeckState {
  track: number;
  playing: boolean;
  /** Server time this state starts. */
  at: number;
  /** Position at `at`, in beats from the start of the track. */
  beat: number;
  /** Speed: 1 is 124 BPM. */
  rate: number;
  /** 0..1 */
  vol: number;
  seq: number;
}

export const STOPPED: DeckState = { track: 0, playing: false, at: 0, beat: 0, rate: 1, vol: 0.8, seq: 0 };

export function beatAt(s: DeckState, t: number): number {
  if (!s.playing) return s.beat;
  return s.beat + ((t - s.at) / 60000) * BASE_BPM * s.rate;
}

/** Server time at which a playing state reaches `beat`. */
function timeOfBeat(s: DeckState, beat: number): number {
  return s.at + ((beat - s.beat) / (BASE_BPM * s.rate)) * 60000;
}

interface Scheduled {
  t: number;
  sources: AudioScheduledSourceNode[];
}

/** One scheduled step, kept for checking sync in tests. */
export interface StepLog {
  deck: DeckId;
  k: number;
  T: number;
}

class Channel {
  history: DeckState[] = [];
  until = 0;
  voices: Scheduled[] = [];
  gain: GainNode;
  constructor(ctx: AudioContext, out: AudioNode) {
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(out);
  }
  stateAt(t: number): DeckState | null {
    let found: DeckState | null = null;
    for (const s of this.history) if (s.at <= t) found = s;
    return found;
  }
}

export class Mixer {
  readonly ctx: AudioContext;
  private channels: Record<DeckId, Channel>;
  private timer = 0;
  log: StepLog[] = [];

  constructor(readonly delay: number) {
    this.ctx = new AudioContext({ latencyHint: "interactive" });
    const master = this.ctx.createDynamicsCompressor();
    master.connect(this.ctx.destination);
    this.channels = { a: new Channel(this.ctx, master), b: new Channel(this.ctx, master) };
  }

  /** The time this mixer is playing now, on the server clock. */
  now(): number {
    return serverNow() - this.delay;
  }

  /** The deck state this mixer is playing now. */
  current(deck: DeckId): DeckState | null {
    return this.channels[deck].stateAt(this.now());
  }

  async start(): Promise<void> {
    await this.ctx.resume();
    this.timer = window.setInterval(() => this.tick(), 25);
    this.tick();
  }

  /** Audio-clock time for a server-clock time on this mixer's timeline. */
  private audioTime(T: number, now: number): number {
    const out = (this.ctx as AudioContext & { outputLatency?: number }).outputLatency || this.ctx.baseLatency || 0;
    return this.ctx.currentTime + (T - now) / 1000 - out;
  }

  /** A new state for a deck: from the DJ's own hands or from presence. */
  apply(deck: DeckId, s: DeckState): void {
    const ch = this.channels[deck];
    const last = ch.history[ch.history.length - 1];
    if (last && last.at === s.at && last.seq === s.seq) return;
    ch.history.push(s);
    ch.history.sort((x, y) => x.at - y.at);
    // Keep what can still matter: the last state before the crowd's "now" and anything after it.
    const now = this.now();
    while (ch.history.length > 2 && ch.history[1].at <= now - 5000) ch.history.shift();
    if (ch.history.length > 64) ch.history.splice(0, ch.history.length - 64);

    if (s.at < ch.until) {
      // Already scheduled past this change: cut what was planned from it on.
      const from = this.audioTime(Math.max(s.at, now), now);
      ch.voices = ch.voices.filter((v) => {
        if (v.t < from) return true;
        for (const src of v.sources) {
          try {
            src.stop();
          } catch {
            /* not started */
          }
        }
        return false;
      });
      ch.until = Math.max(s.at, now);
      this.log = this.log.filter((l) => l.deck !== deck || l.T < ch.until);
    }
    if (s.at <= now) ch.gain.gain.setTargetAtTime(s.playing ? s.vol : 0, this.ctx.currentTime, 0.01);
    this.tick();
  }

  private tick(): void {
    const now = this.now();
    const ahead = document.hidden ? 1500 : 150;
    const end = now + ahead;
    for (const deck of ["a", "b"] as DeckId[]) {
      const ch = this.channels[deck];
      const from = Math.max(ch.until, now);
      if (from >= end) continue;
      const hist = ch.history;
      for (let i = 0; i < hist.length; i++) {
        const s = hist[i];
        const segStart = Math.max(s.at, from);
        const segEnd = Math.min(i + 1 < hist.length ? hist[i + 1].at : Infinity, end);
        if (segEnd <= segStart) continue;
        if (s.at >= from && s.at < end) {
          ch.gain.gain.setTargetAtTime(s.playing ? s.vol : 0, Math.max(this.ctx.currentTime, this.audioTime(s.at, now)), 0.01);
        }
        if (!s.playing) continue;
        const track = TRACKS[s.track] ?? TRACKS[0];
        const k0 = Math.ceil(beatAt(s, segStart) * 4 - 1e-9);
        const k1 = beatAt(s, segEnd) * 4;
        for (let k = k0; k < k1; k++) {
          const T = timeOfBeat(s, k / 4);
          const at = this.audioTime(T, now);
          if (at < this.ctx.currentTime - 0.02) continue;
          const step = ((k % STEPS) + STEPS) % STEPS;
          const sources: AudioScheduledSourceNode[] = [];
          for (const voice of track.step(step)) sources.push(...play(this.ctx, ch.gain, voice, Math.max(at, this.ctx.currentTime)));
          ch.voices.push({ t: at, sources });
          this.log.push({ deck, k, T });
        }
      }
      ch.until = end;
      const old = this.ctx.currentTime - 1;
      ch.voices = ch.voices.filter((v) => v.t > old);
      if (this.log.length > 4000) this.log.splice(0, this.log.length - 4000);
    }
  }
}
