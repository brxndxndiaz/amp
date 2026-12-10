/**
 * amp, put together: two decks and a mixer, your library, a room, controllers and
 * effects. Each part is its own module; this is where they are made and wired to
 * each other, once audio is unlocked. Views get it from Svelte's context.
 *
 * - Alone (/app): one phone plays both decks; the A | B switch picks which deck the
 *   controls drive.
 * - In a room (/r/<id>): two DJs back to back, one deck each, one shared mixer,
 *   and listeners who hear the room 1.5 s behind (app/room/session.ts). The DJ
 *   link carries the room key in its fragment; the listen link doesn't.
 */
import { getContext, setContext } from "svelte";
import { Ui, other, CHANNELS } from "../state/ui.svelte";
import { Room, chatName } from "../room/room.svelte";
import { Library } from "../library/library.svelte";
import { AccountSync } from "../library/account-sync.svelte";
import { Collection, PLAYED_AFTER } from "../library/collection.svelte";
import { label, rowBpm, rowKey, type Track } from "../library/track";
import { AnalysisQueue } from "../analysis/queue";
import { DeckBay } from "../deck/bay";
import { Glide, phaseMs } from "../deck/tempo";
import { CrateSync } from "../room/crate-sync";
import { Solo } from "../library/solo";
import { Mixer, type Ch } from "../mix/mixer";
import { Midi } from "../midi/midi";
import { Controls } from "./controls";
import { FxRack } from "../fx/rack.svelte";
import { SampleBank } from "../fx/sample-bank";
import { serverNow } from "../sync/clock";
import { rememberAlone } from "../state/mode";
import type { RoomKeys } from "../room/keys";
import type { Deck } from "../deck/engine";

const KEY = Symbol("amp");

export class Amp {
  readonly ui = new Ui();
  readonly room = new Room();
  readonly library: Library;
  readonly account: AccountSync;
  /** Playlists and history. */
  readonly collection: Collection;
  readonly analysis: AnalysisQueue;
  readonly bay: DeckBay;
  readonly mixer: Mixer;
  readonly crate: CrateSync;
  readonly solo: Solo;
  readonly glide = new Glide();
  readonly fx: FxRack;
  readonly samples: SampleBank;
  readonly controls: Controls;
  midi: Midi | null = null;
  /** When a controller last moved the shared mixer: counts as a finger on it. */
  midiMixerAt = -1e9;

  constructor(readonly ctx: AudioContext) {
    this.library = new Library({
      onDeck: (t) => this.bay.onDeck(t),
      cuesFound: (t) => this.bay.cuesFound(t),
      gridFound: (t) => this.bay.gridChanged(t),
      saved: () => this.account.schedulePush(),
      added: () => void this.analysis.fill(),
      note: (text) => { this.ui.browseNote = text; },
    });
    this.collection = new Collection(() => this.account.schedulePush());
    this.account = new AccountSync(this.library, this.collection, (t) => this.bay.onDeck(t), () => void this.analysis.fill());
    this.bay = new DeckBay(ctx, {
      library: this.library,
      roomId: () => this.room.keys?.id ?? null,
      inRoom: () => !!this.session,
      roomCopy: (t) => this.crate.roomCopy(t),
      analyse: (t, buf) => void this.analysis.analyse(t, buf),
      mine: (ch) => this.mine(ch),
      changed: () => this.changed(),
      loudness: (ch, lufs) => { this.mixer?.setLoudness(ch, lufs); this.changed(); },
    });
    this.analysis = new AnalysisQueue({
      ctx,
      library: this.library,
      signedIn: () => this.account.signedIn,
      onDeck: (t) => this.bay.onDeck(t),
      gridChanged: (t) => this.bay.gridChanged(t),
      waveReady: (t) => this.bay.redraw(t),
      changed: () => this.changed(),
    });
    // MASTER TEMPO on unless you turned it off: SYNC and the tempo fader keep the key.
    const mtOn = (() => { try { return localStorage.getItem("amp.mt") !== "off"; } catch { return true; } })();
    for (const d of this.deckList) void d.setMasterTempo(mtOn);
    this.mixer = new Mixer(ctx, { a: this.decks.a.out, b: this.decks.b.out });
    this.mixer.output.connect(ctx.destination); // the headphone mix
    for (const d of this.deckList) d.onChange = () => this.changed();
    this.fx = new FxRack(ctx, this.mixer, this.decks);
    this.samples = new SampleBank(ctx, this.fx.sampler, {
      keys: () => this.room.keys,
      session: () => this.session,
      changed: () => this.fxChanged(),
      redraw: () => { this.fx.changed(); this.changed(); },
    });
    this.solo = new Solo(this.bay, this.mixer, this.fx, this.library, () => !this.session, () => this.ui.cur);
    this.crate = new CrateSync({
      library: this.library,
      keys: () => this.room.keys,
      session: () => this.session,
      onDeck: (t) => this.bay.onDeck(t),
    });

    this.controls = new Controls(this);
  }

  get decks(): Record<Ch, Deck> {
    return this.bay.decks;
  }

  get deckList(): Deck[] {
    return CHANNELS.map((ch) => this.bay.decks[ch]);
  }

  get session() {
    return this.room.session;
  }

  /** Does this phone play this deck? Alone: both. In a room: the session decides. */
  mine(ch: Ch): boolean {
    return this.room.controls(ch);
  }

  get listening(): boolean {
    return this.session?.role === "listen";
  }

  /** Listeners can't touch the mixer. */
  get mixerOpen(): boolean {
    return !this.session || this.session.role === "dj";
  }

  /** Deck, mixer or room state changed. */
  changed(): void {
    this.ui.bump();
    this.solo.schedule();
  }

  /** An effect or the sampler changed: redraw, and in a room, tell the others (it's part of the shared mixer). */
  fxChanged(): void {
    this.fx.changed();
    if (this.session?.role === "dj") this.session.mixerTouched();
    this.changed();
  }

  /** Your library (and, alone, the decks and mixer) as you left them, then your account's. */
  async restore(): Promise<void> {
    this.analysis.watch();
    if (this.room.keys && !this.room.keys.secret) return; // listeners have no library
    // Saved when the page goes away, whatever happens below.
    window.addEventListener("pagehide", () => this.solo.save());
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.solo.save(); });
    void this.samples.restore();
    await this.library.restore();
    await this.collection.restore();
    if (!this.room.keys) {
      const cur = await this.solo.restore();
      if (cur) this.ui.cur = cur;
      this.ui.applyLayout();
      this.changed();
    }
    await this.library.restoreFolders();
    await this.account.sync();
  }

  /** Controllers over Web MIDI, where the browser has it. */
  startMidi(): void {
    if (!Midi.supported()) return;
    this.midi = new Midi(this.controls);
    void this.midi.autoConnect();
  }

  /** Join the room in `keys`: as a DJ with the key, as a listener without. */
  async joinRoom(keys: RoomKeys): Promise<boolean> {
    const s = await this.room.join(keys, {
      decks: this.decks,
      mixer: this.mixer,
      trackOn: (ch) => { const t = this.bay.loaded[ch]; return t ? { id: t.id, name: t.name } : null; },
      loadRemote: (ch, ref) => this.bay.loadRemote(ch, ref),
      touchingMixer: () => this.ui.mixerFingers > 0 || performance.now() - this.midiMixerAt < 300,
      changed: () => this.changed(),
      crateChanged: () => void this.crate.refresh(),
      fxSnapshot: () => this.fx.snapshot(),
      applyFx: (f, now) => { this.fx.apply(f, now, (i, ref, name) => void this.samples.fromRoom(i, ref, name)); this.changed(); },
    });
    this.ui.role = this.room.role ?? "solo";
    this.ui.applyLayout();
    if (!s) return false;
    if (s.role === "dj") this.ui.cur = s.home;
    void this.crate.refresh();
    if (s.role === "dj") void this.samples.shareAll();
    s.setName(chatName(this.account.account.name, s));
    this.changed();
    return true;
  }

  /** DJs reply from the keyboard or the chip: a line over the waveforms. */
  openChat(): void {
    if (this.session?.role === "dj" && this.session.mode === "all") this.ui.djSay = true;
  }

  /** Back home (alone): to open a room or come back later. */
  goHome(): void {
    if (this.session) return;
    this.solo.save();
    rememberAlone(false);
    location.href = "/app";
  }

  /** Per deck: the track whose time out loud is being counted for the history, and how long so far. */
  private air: Record<Ch, { t: Track | null; s: number; at: number; done: boolean }> = { a: { t: null, s: 0, at: 0, done: false }, b: { t: null, s: 0, at: 0, done: false } };

  /** A track that has played out loud (fader up, crossfader its way, playing) for 30 s goes in the history, once per load. */
  private countAir(): void {
    const now = performance.now() / 1000;
    for (const ch of CHANNELS) {
      const a = this.air[ch], t = this.bay.loaded[ch];
      if (a.t !== t) { a.t = t; a.s = 0; a.done = false; }
      const dt = Math.min(0.25, Math.max(0, now - a.at));
      a.at = now;
      if (!t || a.done || this.listening || !this.mine(ch) || !this.decks[ch].playing || !this.mixer?.onAir(ch)) continue;
      a.s += dt;
      if (a.s < PLAYED_AFTER) continue;
      a.done = true;
      const own = this.library.tracks.find((x) => x.twin === t) ?? t;
      const { title, artist } = label(own);
      this.collection.played({ key: own.key, title, artist, bpm: Math.round(rowBpm(own) * 10) / 10, code: rowKey(own) });
    }
  }

  /** Every frame: the room's clock, GLIDE, and the controller's lights. */
  frame(): void {
    this.session?.frame();
    this.countAir();
    if (this.glide.step()) this.changed();
    this.fx.tick();
    this.midi?.updateLeds();
  }

  /** What the browser tests read and drive. */
  testHooks(): unknown {
    const amp = this;
    return {
      decks: this.decks, mixer: this.mixer, library: this.library.tracks, ctx: this.ctx, loaded: this.bay.loaded, serverNow, jogs: this.bay.jogs,
      sync: (ch?: Ch) => this.controls.sync(ch ?? this.ui.cur),
      phaseMs: () => phaseMs(this.decks[this.ui.cur], this.decks[other(this.ui.cur)]),
      get cur() { return amp.ui.cur; },
      get session() { return amp.session; },
      get midi() { return amp.midi; },
      send: (name: string) => this.crate.sendForTest(name),
      fx: this.fx, samples: this.samples, ui: this.ui, controls: this.controls, collection: this.collection,
    };
  }
}

export function provideAmp(amp: Amp): void {
  setContext(KEY, amp);
}

export function useAmp(): Amp {
  return getContext<Amp>(KEY);
}
