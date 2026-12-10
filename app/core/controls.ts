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
import type { Bind, ButtonAction, FxAction, Target } from "../midi/controllers";
import type { ChannelState, Ch } from "../mix/mixer";
import type { Track } from "../library/track";
import type { Amp } from "./amp.svelte";
import { keyMatch, shiftKey } from "../library/track";
import { JUMPS, JUMP_SCALES, KEYBOARD, KEY_SHIFTS, LOOP_BEATS, MARK_PADS, PAD_FX, type PadMode } from "../deck/pads";
import { guessMarks } from "../analysis/marks";
import { serverNow } from "../sync/clock";
import type { FxType } from "../fx/effects";
import type { CfxType } from "../fx/cfx";
import type { FxPreset, FxTarget } from "../fx/rack.svelte";
import { CFX } from "../fx/cfx";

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
    if (b === "censor" && !down) { d.censorUp(); return; }
    if (!down || !this.amp.mine(ch)) return;
    if (b === "play") d.playPause();
    else if (b === "cue") d.cueDown();
    else if (b === "sync") this.sync(ch);
    else if (b === "vinyl") this.toggleVinyl(ch);
    else if (b === "loopIn") d.setLoopIn();
    else if (b === "loopOut") d.setLoopOut();
    else if (b === "reloop") d.reloop();
    else if (b === "loopHalf") d.scaleLoop(0.5);
    else if (b === "loopDouble") d.scaleLoop(2);
    else if (b === "slip") d.setSlip(!d.slip);
    else if (b === "quantize") d.setQuantize(!d.quantize);
    else if (b === "reverse") d.setReverse(!d.reverse);
    else if (b === "censor") d.censorDown();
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

  // ---------- performance pads ----------

  padMode(ch: Ch): PadMode {
    return this.amp.ui.padMode[ch];
  }

  setPadMode(ch: Ch, mode: PadMode): void {
    if (this.amp.ui.padMode[ch] === mode) return;
    this.releasePads(ch);
    this.amp.ui.padMode[ch] = mode;
    this.done();
  }

  /**
   * A pad pressed (down) or let go, in the deck's pad mode or the one a
   * controller says it's in. SHIFT: clear a hot cue, stop a sample, step the
   * beat jump size.
   */
  pad(ch: Ch, i: number, down: boolean, opts: { mode?: PadMode; shift?: boolean } = {}): void {
    if (this.amp.listening) return;
    const mode = opts.mode ?? this.padMode(ch);
    if (opts.mode && opts.mode !== this.padMode(ch) && down) this.setPadMode(ch, opts.mode);
    const shift = opts.shift ?? this.amp.ui.shift;
    if (mode === "sampler") { if (down && this.amp.mixerOpen) this.sample(i, shift); return; }
    if (mode === "padfx1" || mode === "padfx2") { this.padFx(ch, mode, i, down); return; }
    if (!down || !this.plays(ch)) return;
    const d = this.deck(ch);
    switch (mode) {
      case "hot": {
        const k = i + 8 * this.amp.ui.hotPage[ch];
        if (shift) d.clearHotCue(k);
        else if (this.amp.ui.hotEdit[ch] && d.hotCues[k] !== null) this.amp.ui.hotOpen = { ch, i: k };
        else d.hotCue(k);
        break;
      }
      case "loop": d.toggleLoop(LOOP_BEATS[i]); break;
      case "jump": {
        if (shift && i >= 6) { this.stepJump(ch, i === 7 ? 1 : -1); return; }
        d.beatJump(JUMPS[i] * this.amp.ui.jumpScale[ch]);
        break;
      }
      case "keyshift": void d.setKeyShift(KEY_SHIFTS[i]); break;
      case "marks": {
        if (i < MARK_PADS.length) { if (shift) d.clearMark(MARK_PADS[i]); else d.markPad(MARK_PADS[i]); }
        else if (i === MARK_PADS.length) {
          const t = this.amp.bay.loaded[ch], a = t && (t.analysis ?? this.amp.bay.sourceOf(t).analysis);
          if (a) d.guessedMarks(guessMarks(a), true);
        }
        break;
      }
      case "keyboard": {
        // Hot cue A (or the cue) at this note: from there, playing.
        void d.setKeyShift(KEYBOARD[i] > 6 ? KEYBOARD[i] - 12 : KEYBOARD[i]);
        const at = d.hotCues[0] ?? d.cue;
        d.jump(at);
        if (!d.playing) d.playPause();
        break;
      }
    }
    this.done();
  }

  /** SHIFT + BEAT JUMP pads 7 / 8: smaller or bigger jumps. */
  stepJump(ch: Ch, dir: -1 | 1): void {
    const s = this.amp.ui.jumpScale[ch];
    const i = JUMP_SCALES.indexOf(s);
    this.amp.ui.jumpScale[ch] = JUMP_SCALES[Math.max(0, Math.min(JUMP_SCALES.length - 1, (i < 0 ? 2 : i) + dir))];
    this.done();
  }

  /** KEY SHIFT by semitones (0 is the track's own key). */
  keyShift(ch: Ch, semitones: number): void {
    if (this.plays(ch)) void this.deck(ch).setKeyShift(semitones);
  }

  /** A hot cue's colour or name. */
  editHotCue(ch: Ch, i: number, change: { color?: string; label?: string }): void {
    if (this.plays(ch)) { this.deck(ch).editHotCue(i, change); this.done(); }
  }

  /** Fine key: up or down by 10 cents. */
  keyNudge(ch: Ch, cents: number): void {
    if (this.plays(ch)) void this.deck(ch).setKeyShift(this.deck(ch).keyShift + cents / 100);
  }

  /** KEY SYNC: shift this deck's key onto the other deck's (or its relative major/minor), the smallest move. */
  keySync(ch: Ch): void {
    if (!this.plays(ch)) return;
    const other: Ch = ch === "a" ? "b" : "a";
    const code = (c: Ch) => { const t = this.amp.bay.loaded[c]; return t?.tagKey ?? t?.analysis?.key.code ?? ""; };
    const mine = code(ch), theirs = shiftKey(code(other), this.deck(other).keyOffset);
    if (!mine || !theirs) { this.amp.ui.flashDeck(ch, "no key to match yet"); return; }
    const d = this.deck(ch), s = keyMatch(mine, theirs, d.keyOffset - d.keyShift);
    if (s === null) { this.amp.ui.flashDeck(ch, "no key to match yet"); return; }
    void d.setKeyShift(s);
  }

  /** BEAT JUMP by beats, from the screen or a key. */
  beatJump(ch: Ch, beats: number): void {
    if (this.plays(ch)) this.deck(ch).beatJump(beats);
  }

  private padFx(ch: Ch, mode: "padfx1" | "padfx2", i: number, down: boolean): void {
    if (!this.amp.mixerOpen || (!this.amp.mine(ch) && down)) return;
    const held = this.amp.fx.held[ch];
    if (down) this.amp.fx.padFx(ch, { mode, i, preset: PAD_FX[mode][i] }, Math.round(serverNow()));
    else if (held && held.mode === mode && held.i === i) this.amp.fx.padFx(ch, null);
    else return;
    this.amp.fxChanged();
  }

  /** Let go of anything a deck's pads hold (a pad mode changed). */
  private releasePads(ch: Ch): void {
    if (this.amp.fx.held[ch]) { this.amp.fx.padFx(ch, null); this.amp.fxChanged(); }
  }

  // ---------- sampler ----------

  /** A sampler pad: play the sound (from the start), or with SHIFT stop it. */
  sample(i: number, stop = false): void {
    if (!this.amp.mixerOpen) return;
    const s = this.amp.fx.sampler;
    // SHIFT on a sound that isn't playing ejects it, as on a DDJ.
    if (stop && !s.isPlaying(i) && s.slots[i]) { this.amp.samples.clear(i); return; }
    this.amp.fx.hit(i, stop, Math.round(serverNow()));
    this.amp.fxChanged();
  }

  samplerVolume(v: number): void {
    if (!this.amp.mixerOpen) return;
    this.amp.fx.setSamplerVolume(v);
    this.amp.fxChanged();
  }

  // ---------- BEAT FX ----------

  private fxDo(f: () => void): void {
    if (!this.amp.mixerOpen) return;
    f();
    this.amp.fxChanged();
  }

  fxSelect(type: FxType): void { this.fxDo(() => this.amp.fx.selectBeat(type)); }
  /** BEAT FX SELECT (SHIFT: the one before). */
  fxNext(dir: -1 | 1 = 1): void { this.fxDo(() => this.amp.fx.stepEffect(dir)); }
  /** BEAT ◀ ▶. */
  fxBeats(dir: -1 | 1): void { this.fxDo(() => this.amp.fx.stepBeats(dir)); }
  fxSetBeats(b: number): void { this.fxDo(() => this.amp.fx.setBeats(b)); }
  fxLevel(v: number): void { this.fxDo(() => this.amp.fx.setLevel(v)); }
  fxOn(on: boolean = !this.amp.fx.beat.on): void { this.fxDo(() => this.amp.fx.setOn(on)); }
  fxTarget(t: FxTarget): void { this.fxDo(() => this.amp.fx.setTarget(t)); }
  /** The chain: an effect in second or third place (null takes it out), its beats, a saved chain. */
  fxLink(k: number, type: FxType | null): void { this.fxDo(() => this.amp.fx.setLink(k, type)); }
  fxLinkBeats(k: number, dir: -1 | 1): void { this.fxDo(() => this.amp.fx.linkBeats(k, dir)); }
  fxPreset(p: FxPreset): void { this.fxDo(() => this.amp.fx.setChain(p.fx)); }
  /** BEAT FX CUE: the effect in your own headphones (not shared: the room hears it only with ON). */
  fxCue(cue: boolean = !this.amp.fx.beat.cue): void { if (!this.amp.mixerOpen) return; this.amp.fx.setCue(cue); this.amp.changed(); }

  // ---------- Smart CFX ----------

  cfx(ch: Ch, t: CfxType): void { this.fxDo(() => this.amp.fx.setCfx(ch, t)); }

  /** The channel's CFX button: the next colour effect. */
  nextCfx(ch: Ch): void {
    const i = CFX.findIndex((c) => c.type === this.amp.fx.cfx[ch].type);
    this.cfx(ch, CFX[(i + 1) % CFX.length].type);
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

  /** The crossfader curve: 0 smooth, 0.5 in between, 1 a sharp cut. Part of the shared mixer in a room. */
  xCurve(v: number): void {
    if (!this.amp.mixerOpen) return;
    this.amp.mixer.setXCurve(v);
    this.amp.session?.mixerTouched();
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
    if (t === "fxLevel") return this.amp.fx.beat.level;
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
    if (t === "fxLevel") { this.fxLevel(v); return; }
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

  fx(a: FxAction): void {
    switch (a) {
      case "next": this.fxNext(1); break;
      case "prev": this.fxNext(-1); break;
      case "beatdown": this.fxBeats(-1); break;
      case "beatup": this.fxBeats(1); break;
      case "onoff": this.fxOn(); break;
      case "alloff": this.fxOn(false); break;
    }
  }

  fxTargetNow(): FxTarget {
    return this.amp.fx.beatTarget;
  }

  lit(b: Bind): boolean {
    if (b.k === "touch" || b.k === "wheel" || b.k === "abs" || b.k === "fxch") return false;
    if (b.k === "fx") return b.a === "onoff" && this.amp.fx.beat.on;
    if (b.k === "padmode") return this.padMode(b.ch) === b.mode;
    const d = this.deck(b.ch);
    switch (b.k) {
      case "button":
        if (b.b === "play") return d.playing;
        if (b.b === "cue") return !!d.buf && (d.busy || (!d.playing && Math.abs(d.position() - d.cue) < 0.02));
        if (b.b === "pfl") return this.amp.mixer.cue[b.ch];
        if (b.b === "vinyl") return this.amp.bay.jogs[b.ch].mode === "vinyl";
        if (b.b === "loopIn" || b.b === "loopOut") return !!d.loop;
        if (b.b === "reloop") return !!d.loop || !!d.lastLoop;
        if (b.b === "slip") return d.slip;
        if (b.b === "quantize") return d.quantize;
        if (b.b === "reverse") return d.reverse && !d.censoring;
        if (b.b === "censor") return d.censoring;
        return false;
      case "hot": return d.hotCues[b.i] !== null;
      case "loop": return d.loop?.beats === b.beats;
      case "pad": return this.padLit(b.ch, b.i, b.mode);
    }
  }

  /** Is a pad lit (on screen and on a controller)? With `mode`, only while the deck is in that mode. */
  padLit(ch: Ch, i: number, mode?: PadMode): boolean {
    const now = this.padMode(ch);
    if (mode && mode !== now) return false;
    const d = this.deck(ch), m = mode ?? now;
    switch (m) {
      case "hot": return d.hotCues[i + 8 * this.amp.ui.hotPage[ch]] != null;
      case "loop": return !!d.loop && Math.abs(d.loop.beats - (mode ? LOOP_BEATS[i] : [1, 2, 4, 8][i])) < 1e-6;
      case "jump": return !!d.grid;
      case "padfx1": case "padfx2": { const h = this.amp.fx.held[ch]; return !!h && h.mode === m && h.i === i; }
      case "sampler": return !!this.amp.fx.sampler.slots[i]?.buffer;
      case "keyshift": return !!d.buf && d.keyShift === KEY_SHIFTS[i];
      case "marks": return i < MARK_PADS.length && d.marks[MARK_PADS[i]] !== null;
      case "keyboard": return !!d.buf;
    }
  }

  /** Controllers or their status changed. */
  changed(): void {
    this.done();
  }
}
