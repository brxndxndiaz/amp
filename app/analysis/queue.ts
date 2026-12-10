/**
 * BPM, beat grid, key and waveform for every track, one at a time, whatever
 * screen is showing. A track seen before comes from the device's memory or the
 * account. One track going wrong never stops the rest, and the queue picks itself
 * up again (every few seconds, and when amp comes back to the front).
 */
import { analyse, toAnalysisPcm } from "./client";
import type { AnalysisResult } from "./types";
import { getAnalysis, putAnalysis } from "../library/store";
import { pullAnalysis, pushAnalysis } from "../library/account";
import { current, isCrate, type Track } from "../library/track";
import type { Library } from "../library/library.svelte";

export interface AnalysisHost {
  ctx: AudioContext;
  library: Library;
  signedIn(): boolean;
  onDeck(t: Track): boolean;
  /** A track's grid arrived: decks that hold it take it. */
  gridChanged(t: Track): void;
  /** Its waveform is ready ahead of the rest: decks holding it redraw. */
  waveReady(t: Track): void;
  changed(): void;
}

export class AnalysisQueue {
  private filling = false;
  /** Tracks being analysed right now, whoever started it (the queue, or loading onto a deck). */
  private analysing = new Set<Track>();
  /** Tries per track, so a crash is retried once and a file that can never be read isn't retried forever. */
  private tries = new WeakMap<Track, number>();

  constructor(private host: AnalysisHost) {}

  /** Waiting for analysis: shown as such in the list. */
  queued(t: Track): boolean {
    return !!t.read && !current(t.analysis) && (this.tries.get(t) ?? 0) < 2 && !t.status.startsWith("this file");
  }

  /** Keep the queue going: every few seconds and when amp comes back to the front. */
  watch(): void {
    setInterval(() => void this.fill(), 3000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) void this.fill(); });
  }

  async fill(): Promise<void> {
    if (this.filling) return;
    this.filling = true;
    const { library } = this.host;
    try {
      for (;;) {
        const t = library.tracks.find((x) => this.queued(x) && !this.analysing.has(x) && !/^(sending|reading|downloading|waiting|removing)/.test(x.status));
        if (!t) break;
        this.tries.set(t, (this.tries.get(t) ?? 0) + 1);
        try {
          const cached = await this.cached(t);
          if (cached) { t.analysis = cached; library.applyRekordbox(t); this.host.gridChanged(t); library.changed(); continue; }
          let buf: AudioBuffer;
          try {
            buf = t.buffer ?? (await this.host.ctx.decodeAudioData(await (await t.read!()).arrayBuffer()));
          } catch {
            if ((this.tries.get(t) ?? 0) >= 2) { t.status = "this file can't be played"; library.changed(); }
            continue;
          }
          if (this.host.onDeck(t)) t.buffer = buf;
          await this.analyse(t, buf);
        } catch {
          // whatever it was, the next track goes on
        }
        library.changed();
      }
    } finally {
      this.filling = false;
    }
  }

  /** An analysis by this version, from the device or the account. */
  private async cached(t: Track): Promise<AnalysisResult | null> {
    if (!t.key) return null;
    const local = await getAnalysis(t.key).catch(() => null);
    const found = current(local) ? local : this.host.signedIn() ? await pullAnalysis(t.key).then((a) => (current(a) ? a : null)) : null;
    if (found) void putAnalysis(t.key, found).catch(() => {});
    return found;
  }

  /** Analyse a track now (urgently if it's on a deck), kept on the device for next time. */
  async analyse(t: Track, buf: AudioBuffer): Promise<void> {
    if (current(t.analysis) || this.analysing.has(t)) return;
    const { library } = this.host;
    this.analysing.add(t);
    t.status = "finding the BPM and beat grid…";
    library.changed();
    try {
      const pcm = await toAnalysisPcm(buf);
      const handMade = t.analysis?.grid?.edited ? t.analysis.grid : null;
      const urgent = this.host.onDeck(t) || (!!t.twin && this.host.onDeck(t.twin));
      t.analysis = await analyse(pcm, (stage) => {
        if (stage === "grid" && t.status.startsWith("finding")) { t.status = "finding the key…"; library.changed(); }
      }, {
        urgent,
        onWave: (bands) => {
          const wave: AnalysisResult = { grid: null, key: { name: "", code: "", strength: 0 }, bands, block: 128, sampleRate: 44100, ms: 0 };
          t.wave = wave;
          if (t.twin) t.twin.wave = wave;
          this.host.waveReady(t);
        },
      });
      t.wave = undefined;
      if (t.twin) t.twin.wave = undefined;
      if (handMade) t.analysis.grid = handMade; // your own grid wins over a new analysis
      else library.applyRekordbox(t); // or rekordbox's
      if (t.status.startsWith("finding")) t.status = "";
      if (t.key) void putAnalysis(t.key, t.analysis);
      if (t.key && this.host.signedIn() && !isCrate(t)) void pushAnalysis(t.key, t.analysis);
      this.host.gridChanged(t);
    } catch {
      // Retried once by the queue; after that the row says so.
      if (t.status.startsWith("finding")) t.status = (this.tries.get(t) ?? 0) >= 2 ? "couldn't find the BPM and key" : "";
    } finally {
      this.analysing.delete(t);
    }
    library.changed();
    this.host.changed();
  }
}
