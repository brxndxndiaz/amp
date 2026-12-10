/**
 * Every action a DJ can take, with the room's rules applied once: in a room only
 * your decks and the shared mixer answer, and listeners have no controls. The
 * screen, the computer keyboard and DJ controllers (as the MIDI host) all act
 * through here, so a key or a pad does exactly what the button on screen does.
 */
import { other } from "../state/ui.svelte";
import { nextRange, sync } from "../deck/tempo";
import { editGrid, type GridEdit } from "../deck/grid-edit";
import type { MidiHost } from "../midi/midi";
import type { Bind, ButtonAction, Target } from "../midi/controllers";
import type { ChannelState, Ch } from "../mix/mixer";
import type { Track } from "../library/track";
import type { Amp } from "./amp.svelte";

export class Controls implements MidiHost {
  private hintAt: Partial<Record<Ch, number>> = {};

  constructor(private amp: Amp) {}

  private deck(ch: Ch) {
    return this.amp.decks[ch];
  }

  /** Does this phone play this deck? */
  plays(ch: Ch): boolean {
    return !this.amp.listening && this.amp.mine(ch);
  }

  private done(): void {
    this.amp.changed();
  }

  // ---------- transport ----------

  press(ch: Ch, b: ButtonAction, down: boolean): void {
    if (this.amp.listening) return;
    if (b === "pfl") { if (down) this.pfl(ch); return; }
    const d = this.deck(ch);
    if (b === "cue" && !down) { d.cueUp(); return; } // a release always lands
    if (!down || !this.amp.mine(ch)) return;
    if (b === "play") d.playPause();
    else if (b === "cue") d.cueDown();
    else if (b === "sync") this.sync(ch);
    else if (b === "vinyl") this.toggleVinyl(ch);
  }

  play(ch: Ch): void { this.press(ch, "play", true); }
  cueDown(ch: Ch): void { this.press(ch, "cue", true); }
  cueUp(ch: Ch): void { this.press(ch, "cue", false); }

  hot(ch: Ch, i: number): void {
    if (this.plays(ch)) this.deck(ch).hotCue(i);
  }

  clearHot(ch: Ch, i: number): void {
    if (this.plays(ch)) this.deck(ch).clearHotCue(i);
  }

  loop(ch: Ch, beats: number): void {
    if (this.plays(ch)) this.deck(ch).toggleLoop(beats);
  }

  /** Match this deck's tempo and beat to the other deck. */
  sync(ch: Ch): void {
    if (!this.plays(ch)) return;
    const why = sync(this.deck(ch), this.deck(other(ch)));
    if (why) this.amp.ui.flashDeck(ch, why);
  }

  /** GLIDE: move both decks together to this track's own tempo. */
  glide(ch: Ch): void {
    if (!this.plays(ch)) return;
    const o = other(ch);
    this.amp.ui.flashDeck(ch, this.amp.glide.toggle(this.deck(ch), this.deck(o), () => this.amp.mine(ch), () => this.amp.mine(o), o.toUpperCase()));
    this.done();
  }

  toggleVinyl(ch: Ch): void {
    const j = this.amp.bay.jogs[ch];
    j.mode = j.mode === "cdj" ? "vinyl" : "cdj";
    this.done();
  }

  /** MASTER TEMPO for a deck; the choice is remembered for next time. */
  toggleMasterTempo(ch: Ch): void {
    if (!this.plays(ch)) return;
    const d = this.deck(ch), on = !d.masterTempo;
    void d.setMasterTempo(on).then(() => { d.onMotion(); this.done(); });
    try { localStorage.setItem("amp.mt", on ? "on" : "off"); } catch { /* private mode */ }
  }

  /** Tempo range ±8 → ±16 → WIDE ±50 → ±8. */
  cycleRange(ch: Ch): void {
    if (!this.plays(ch)) return;
    nextRange(this.deck(ch));
    this.done();
  }

  setPitch(ch: Ch, pct: number): void {
    if (this.plays(ch)) this.deck(ch).setPitch(pct);
  }

  /** Held: a little faster or slower, like pushing the platter; paused, frame search. */
  nudge(ch: Ch, dir: number, big: boolean): void {
    const d = this.deck(ch);
    if (!d.buf || !this.plays(ch)) return;
    if (d.playing) d.setBend(dir * (big ? 0.08 : 0.03));
    else d.frameSearch(dir * (big ? 30 : 3));
  }

  /** Paused: move to a place in the track (the whole-track waveform). */
  seek(ch: Ch, fraction: number): void {
    const d = this.deck(ch);
    if (!d.playing && this.plays(ch)) d.seek(fraction * d.duration);
  }

  editGrid(ch: Ch, what: GridEdit, fine = false): void {
    const t = this.amp.bay.loaded[ch];
    if (!t || !this.plays(ch)) return;
    editGrid(this.deck(ch), t, what, fine, {
      signedIn: () => this.amp.account.signedIn,
      changed: () => { this.amp.bay.overviews[ch] = null; this.amp.library.changed(); this.done(); },
      note: (text) => this.amp.ui.flashDeck(ch, text),
    });
  }

  // ---------- tracks ----------

  /** LOAD a track onto a deck; a phone shows the deck once it's on. */
  async load(t: Track, ch: Ch): Promise<void> {
    if (this.amp.listening) return;
    if (this.deck(ch).playing && this.amp.mine(ch)) { this.amp.library.flash(t, `deck ${ch.toUpperCase()} is playing`); return; }
    if (await this.amp.bay.load(t, ch)) {
      if (this.amp.ui.layout === "phone") this.amp.ui.tab = "DECK";
      this.done();
    }
  }

  // ---------- mixer ----------

  mix(ch: Ch, key: keyof ChannelState, v: number): void {
    if (!this.amp.mixerOpen) return;
    this.amp.mixer.set(ch, key, v);
    this.amp.session?.mixerTouched();
    this.done();
  }

  xfader(v: number): void {
    if (!this.amp.mixerOpen) return;
    this.amp.mixer.setX(v);
    this.amp.session?.mixerTouched();
    this.done();
  }

  /** The channel's headphone CUE (each phone's own). */
  pfl(ch: Ch): void {
    this.amp.mixer.toggleCue(ch);
    this.done();
  }

  phones(key: "mix" | "level", v: number): void {
    this.amp.mixer.setPhones(key, v);
    this.done();
  }

  split(): void {
    this.amp.mixer.toggleSplit();
    this.done();
  }

  // ---------- the MIDI host ----------

  jog = (ch: Ch) => this.amp.bay.jogs[ch];

  value(t: Target, ch?: Ch): number {
    const m = this.amp.mixer;
    if (t === "tempo") return (this.deck(ch!).pitch / this.deck(ch!).tempoRange) * 8;
    if (t === "xfader") return m.xfader;
    if (t === "phonesMix") return m.phones.mix;
    if (t === "phonesLevel") return m.phones.level;
    return m.state[ch!][t];
  }

  set(t: Target, ch: Ch | undefined, v: number): void {
    if (this.amp.listening) return;
    if (t === "tempo") { this.setPitch(ch!, (v / 8) * this.deck(ch!).tempoRange); return; }
    if (t === "phonesMix" || t === "phonesLevel") { this.phones(t === "phonesMix" ? "mix" : "level", v); return; }
    if (!this.amp.mixerOpen) return;
    this.amp.midiMixerAt = performance.now();
    if (t === "xfader") this.xfader(v);
    else this.mix(ch!, t, v);
  }

  hint(ch: Ch, text: string): void {
    const now = performance.now();
    if (now - (this.hintAt[ch] ?? 0) < 1500) return;
    this.hintAt[ch] = now;
    this.amp.ui.flashDeck(ch, text);
  }

  live(ch?: Ch): boolean {
    return ch ? this.deck(ch).playing : this.amp.deckList.some((d) => d.playing);
  }

  lit(b: Bind, padMode: "hot" | "loop"): boolean {
    if (b.k === "padmode" || b.k === "touch" || b.k === "wheel" || b.k === "abs") return false;
    const d = this.deck(b.ch);
    switch (b.k) {
      case "button":
        if (b.b === "play") return d.playing;
        if (b.b === "cue") return !!d.buf && (d.busy || (!d.playing && Math.abs(d.position() - d.cue) < 0.02));
        if (b.b === "pfl") return this.amp.mixer.cue[b.ch];
        if (b.b === "vinyl") return this.amp.bay.jogs[b.ch].mode === "vinyl";
        return false;
      case "hot": return d.hotCues[b.i] !== null;
      case "loop": return d.loop?.beats === b.beats;
      case "pad": return padMode === "hot" ? d.hotCues[b.i] !== null : d.loop?.beats === [1, 2, 4, 8][b.i];
    }
  }

  /** Controllers or their status changed. */
  changed(): void {
    this.done();
  }
}
