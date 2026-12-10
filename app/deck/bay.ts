/**
 * The two decks and what's on them: which track each holds, getting its audio
 * (from this device, or streamed from the room), and passing a track's grid and
 * cues to the deck that holds it.
 */
import { cleanMarks, guessMarks } from "../analysis/marks";
import { Deck, HOT_CUES, HOT_COLORS, cleanMeta, type HotMeta } from "./engine";
import { Jog } from "./jog";
import { decodeFast, streamDecode, whole, type DeckAudio } from "./audio";
import { downloadAnalysis } from "../room/crate";
import { durationOf, isCrate, type Track } from "../library/track";
import type { Library } from "../library/library.svelte";
import type { TrackRef } from "../room/session";
import type { Ch } from "../mix/mixer";
import type { overviewImage } from "../ui/draw";

export const DECKS: readonly Ch[] = ["a", "b"];

export interface BayHost {
  library: Library;
  /** The room's id, if in one. */
  roomId(): string | null;
  inRoom(): boolean;
  /** In a room: the room's copy of one of your tracks (sent to the crate as it plays). */
  roomCopy(t: Track): Track | null;
  /** The whole track decoded and it has no analysis: analyse it. */
  analyse(t: Track, buf: AudioBuffer): void;
  mine(ch: Ch): boolean;
  changed(): void;
  /** The track on a deck has (or now has) a measured loudness. */
  loudness(ch: Ch, lufs: number | undefined): void;
}

export class DeckBay {
  readonly decks: Record<Ch, Deck>;
  /** Each deck's jog, shared by the wheel on screen and a controller's (app/deck/jog.ts). */
  readonly jogs: Record<Ch, Jog>;
  readonly loaded: Record<Ch, Track | null> = { a: null, b: null };
  /** Each deck's whole-track waveform picture, drawn once per track and size. */
  readonly overviews: Record<Ch, ReturnType<typeof overviewImage> | null> = { a: null, b: null };
  private decoding = new Map<Track, Promise<DeckAudio>>();

  constructor(private ctx: AudioContext, private host: BayHost) {
    this.decks = { a: new Deck(ctx), b: new Deck(ctx) };
    this.jogs = { a: new Jog(() => this.decks.a), b: new Jog(() => this.decks.b) };
  }

  /** Is this track (or its room copy) on a deck? */
  onDeck(t: Track): boolean {
    return DECKS.some((ch) => this.holds(ch, t));
  }

  holds(ch: Ch, t: Track): boolean {
    return this.loaded[ch] === t || (!!t.twin && this.loaded[ch] === t.twin);
  }

  /** The room's copy of one of your tracks plays from your own file. */
  sourceOf(t: Track): Track {
    return t.mine ? this.host.library.tracks.find((x) => x.twin === t) ?? t : t;
  }

  /** A track's grid arrived: decks that hold it get it. */
  gridChanged(t: Track): void {
    for (const ch of DECKS) {
      if (!this.holds(ch, t)) continue;
      this.decks[ch].setGrid(t.analysis?.grid ?? null);
      const an = t.analysis ?? this.sourceOf(t).analysis;
      if (an) this.decks[ch].guessedMarks(guessMarks(an));
      this.host.loudness(ch, t.analysis?.lufs ?? this.sourceOf(t).analysis?.lufs);
      this.overviews[ch] = null;
    }
    if (t.twin && !t.twin.analysis) t.twin.analysis = t.analysis;
  }

  /** Hot cues came with a track: a deck holding it without cues of its own takes them. */
  cuesFound(t: Track): void {
    if (!t.hot) return;
    for (const ch of DECKS) {
      const d = this.decks[ch];
      if (this.holds(ch, t) && !d.hotCues.some((h) => h !== null)) { d.hotCues = padCues(t.hot); d.hotMeta = padMeta(t.hotMeta, d.hotCues); d.onChange(); }
    }
  }

  /** Its waveform needs drawing again. */
  redraw(t: Track): void {
    for (const ch of DECKS) if (this.holds(ch, t)) this.overviews[ch] = null;
  }

  /** Audio for a deck: one of your tracks is read from this device, a room track is downloaded (waiting for it if it's still on its way). */
  audioFor(t: Track): Promise<DeckAudio> {
    if (t.buffer) return Promise.resolve(whole(t.buffer));
    const running = this.decoding.get(t);
    if (running) return running;
    const lib = this.host.library;
    const job = (async (): Promise<DeckAudio> => {
      const room = this.host.roomId();
      let audio: DeckAudio;
      if (t.read) {
        audio = await decodeFast(this.ctx, await t.read(), durationOf(t));
      } else if (isCrate(t) && room) {
        if (!t.analysis) void downloadAnalysis(room, t.id.slice(2)).then((a) => { if (a && !t.analysis) { t.analysis = a; this.gridChanged(t); lib.changed(); } });
        audio = await streamDecode(this.ctx, room, t.id.slice(2), durationOf(t), (s) => { if (t.status !== s) { t.status = s; lib.changed(); } });
      } else {
        throw new Error("this track isn't on this phone");
      }
      void audio.full.then(async (buf) => {
        if (this.onDeck(t)) t.buffer = buf;
        if (!t.analysis && room && isCrate(t)) t.analysis = await downloadAnalysis(room, t.id.slice(2)); // sent after the first part
        if (t.analysis) this.gridChanged(t);
        else if (!t.status) this.host.analyse(t, buf);
      }).catch(() => {});
      return audio;
    })();
    this.decoding.set(t, job);
    job.catch(() => lib.flash(t, "couldn't get this track", 4000)).finally(() => this.decoding.delete(t));
    return job;
  }

  /** LOAD: put a track on a deck (never on one that's playing, never on the partner's). True once it's on. */
  async load(t: Track, ch: Ch): Promise<boolean> {
    if (this.decks[ch].playing || !this.host.mine(ch)) return false;
    let use = t;
    if (this.host.inRoom()) {
      if (t.read) { const c = this.host.roomCopy(t); if (!c) return false; use = c; }
      else if (!isCrate(t)) return false;
    }
    let audio: DeckAudio;
    try { audio = await this.audioFor(this.sourceOf(use)); } catch { return false; }
    if (this.decks[ch].playing || !this.host.mine(ch)) return false; // it may have changed while the track was read
    this.put(ch, use, audio);
    return true;
  }

  /** The partner's deck (or, for a listener, both): load what the room says is on it. */
  async loadRemote(ch: Ch, ref: TrackRef): Promise<boolean> {
    const lib = this.host.library;
    let t = lib.find(ref.id);
    if (!t && /^c:[a-z0-9]{12,32}$/.test(ref.id)) {
      t = { id: ref.id, name: String(ref.name).slice(0, 120), source: "in the room", buffer: null, analysis: null, status: "" };
      lib.tracks.push(t);
    }
    if (!t) return false;
    try {
      this.put(ch, t, await this.audioFor(this.sourceOf(t)));
      return true;
    } catch {
      return false;
    }
  }

  /** Put a track on a deck; the track it replaces lets go of its audio unless the other deck has it. */
  put(ch: Ch, t: Track, audio: DeckAudio): void {
    const src = this.sourceOf(t), d = this.decks[ch];
    const old = this.loaded[ch];
    this.loaded[ch] = t;
    this.overviews[ch] = null;
    d.load(audio.first, (t.analysis ?? src.analysis)?.grid ?? null, Math.max(audio.first.duration, audio.duration ?? 0, durationOf(src)));
    this.host.loudness(ch, (t.analysis ?? src.analysis)?.lufs);
    // The cue and hot cues it had last time, as a CDJ remembers them for a track.
    if (src.cue !== undefined && !this.host.inRoom()) { d.cue = src.cue; d.seek(src.cue); }
    if (src.hot && !this.host.inRoom()) { d.hotCues = padCues(src.hot); d.hotMeta = padMeta(src.hotMeta, d.hotCues); }
    // INTRO/OUTRO: as set by hand last time, else guessed from the analysis.
    const an = t.analysis ?? src.analysis;
    if (src.marks && !this.host.inRoom()) { d.marks = cleanMarks(src.marks, d.duration); d.marksSet = true; }
    else if (an) d.guessedMarks(guessMarks(an));
    audio.grow?.((more) => { if (this.loaded[ch] === t) d.complete(more, false); });
    void audio.full.then((buf) => {
      if (this.loaded[ch] === t) d.complete(buf);
      if (this.onDeck(src)) src.buffer = buf;
      this.host.changed();
    }).catch(() => {});
    if (old && old !== t && !this.onDeck(old)) {
      old.buffer = null;
      const os = this.sourceOf(old);
      if (!this.onDeck(os)) os.buffer = null;
    }
    this.host.library.changed();
  }
}

/** A track's hot cues on the deck's sixteen pads (a track saved with eight gets eight more, empty). */
function padCues(hot: (number | null)[]): (number | null)[] {
  return Array.from({ length: HOT_CUES }, (_, i) => (typeof hot[i] === "number" ? hot[i] : null));
}
/** Their colours and names: as saved, or each pad's own colour. */
function padMeta(meta: (HotMeta | null)[] | undefined, hot: (number | null)[]): (HotMeta | null)[] {
  return hot.map((at, i) => (at === null ? null : cleanMeta(meta?.[i] ?? { color: HOT_COLORS[i % 8] }, at) ?? { color: HOT_COLORS[i % 8] }));
}
