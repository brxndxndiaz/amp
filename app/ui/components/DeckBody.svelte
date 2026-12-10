<script lang="ts">
  /** A deck's controls: the performance pads, CUE and PLAY, the jog, VINYL, SYNC, GLIDE, the tempo fader, and the loop row (IN, OUT, RELOOP, ½× 2×, SLIP, QUANTIZE). */
  import { useAmp } from "../../core/amp.svelte";
  import { keyFor } from "../../input/keymap";
  import { drag, hold, press } from "../actions";
  import Jog from "./Jog.svelte";
  import PadRow from "./PadRow.svelte";
  import type { Ch } from "../../mix/mixer";

  let { ch }: { ch: Ch } = $props();
  const amp = useAmp();
  const { ui, controls } = amp;
  const d = $derived(amp.decks[ch]);
  const D = $derived(ch.toUpperCase());

  const view = $derived.by(() => {
    void ui.v;
    const s = amp.session;
    return {
      playing: d.playing,
      rev: d.reverse && !d.censoring, censor: d.censoring, loop: !!d.loop, loopIn: d.loopIn !== null, last: !!d.lastLoop, slip: d.slip, q: d.quantize,
      loopLen: d.loop ? (d.loop.beats ? (d.loop.beats >= 1 ? String(Math.round(d.loop.beats * 100) / 100) : `1/${Math.round(1 / d.loop.beats)}`) : "∞") : "",
      vinyl: amp.bay.jogs[ch].mode === "vinyl",
      pitchAt: (d.pitch / d.tempoRange + 1) / 2,
      remote: !!s && !s.controls(ch),
    };
  });

  // An empty SAMPLER pad: choose a sound for it.
  let sampleInput: HTMLInputElement | undefined = $state();
  let sampleSlot = -1;
  function pick(i: number): void {
    sampleSlot = i;
    sampleInput?.click();
  }
  async function sampleChosen(): Promise<void> {
    const f = sampleInput?.files?.[0];
    if (sampleInput) sampleInput.value = "";
    if (!f || sampleSlot < 0) return;
    try { await amp.samples.load(sampleSlot, f, f.name.replace(/\.[^.]+$/, "").slice(0, 40)); }
    catch (e) { ui.flashDeck(ch, (e as Error).message); }
  }

  // The tempo fader: minus at the top, plus at the bottom, like a CDJ.
  let faderH = $state(0);
  function tempo(_fx: number, fy: number): void {
    if (!controls.plays(ch)) return;
    let pct = (fy * 2 - 1) * d.tempoRange;
    if (Math.abs(pct) < 0.15) pct = 0;
    controls.setPitch(ch, Math.round(pct * 10) / 10);
  }
</script>

<div class="part body" class:remote={view.remote} data-ch={ch} onpointerdowncapture={() => { if (ui.cur !== ch) ui.cur = ch; }}>
  <PadRow {ch} row={0} {pick} />
  <div class="controls">
    <div class="left">
      <button type="button" class="round cue" data-cue data-kbd={keyFor(ch, "cue")} use:hold={{ down: () => controls.cueDown(ch), up: () => controls.cueUp(ch) }}>CUE</button>
      <button type="button" class="round play" class:on={view.playing} data-play data-kbd={keyFor(ch, "play")} aria-label="play or pause deck {D}" use:press={() => controls.play(ch)}><svg width="26" height="22" viewBox="0 0 26 22" aria-hidden="true"><path d="M2 2 L12 11 L2 20 Z"/><rect x="16" y="2" width="3" height="18"/><rect x="21" y="2" width="3" height="18"/></svg></button>
    </div>
    <Jog {ch} />
    <div class="right">
      <button type="button" class="mini vinyl" class:on={view.vinyl} data-vinyl aria-label="jog mode: vinyl" aria-pressed={view.vinyl} use:press={() => controls.toggleVinyl(ch)}>VINYL</button>
      <button type="button" class="mini sync" data-sync data-kbd={keyFor(ch, "sync")} use:press={() => controls.sync(ch)}>SYNC</button>
      <button type="button" class="mini glide" data-glide title="tempo transition: both decks move together from the tempo they share now to this track's own tempo, over 4 bars, staying in step" use:press={() => controls.glide(ch)}>GLIDE</button>
      <div class="fader" data-tempo aria-label="deck {D} tempo" bind:clientHeight={faderH} use:drag={tempo}><span class="track"></span><span class="zero"></span><span class="knob" style:top="{12 + view.pitchAt * (faderH - 24) - 11}px"></span></div>
      <span class="mono tiny muted">TEMPO</span>
    </div>
  </div>
  <div class="looprow" role="group" aria-label="deck {D} loop">
    <button type="button" class="mini" class:on={view.loopIn && !view.loop} data-loopin title="loop in: the loop starts here" use:press={() => controls.press(ch, "loopIn", true)}>IN</button>
    <button type="button" class="mini" class:on={view.loop} data-loopout title="loop out: loop from IN to here (or leave the loop)" use:press={() => controls.press(ch, "loopOut", true)}>OUT</button>
    <button type="button" class="mini" class:on={view.loop} data-reloop title="reloop / exit: back into the last loop, or out of this one" use:press={() => controls.press(ch, "reloop", true)} disabled={!view.loop && !view.last}>RELOOP</button>
    <button type="button" class="mini" data-loophalf aria-label="half the loop" use:press={() => controls.press(ch, "loopHalf", true)} disabled={!view.loop}>½×</button>
    <span class="mono tiny looplen" data-looplen>{view.loopLen}</span>
    <button type="button" class="mini" data-loopdouble aria-label="double the loop" use:press={() => controls.press(ch, "loopDouble", true)} disabled={!view.loop}>2×</button>
    <button type="button" class="mini" class:on={view.slip} aria-pressed={view.slip} data-slip title="slip: loops and scratches play over the track; let go and it carries on where it would have been" use:press={() => controls.press(ch, "slip", true)}>SLIP</button>
    <button type="button" class="mini" class:on={view.rev} aria-pressed={view.rev} data-reverse title="reverse: play backwards" use:press={() => controls.press(ch, "reverse", true)}>REV</button>
    <button type="button" class="mini" class:on={view.censor} data-censor title="censor: backwards while held, then on from where the track would be" use:hold={{ down: () => controls.press(ch, "censor", true), up: () => controls.press(ch, "censor", false) }}>CENSOR</button>
    <button type="button" class="mini" class:on={view.q} aria-pressed={view.q} data-quantize title="quantize: cues and loops land on the beat" use:press={() => controls.press(ch, "quantize", true)}>Q</button>
  </div>
  <PadRow {ch} row={1} {pick} />
  <input type="file" accept="audio/*" hidden bind:this={sampleInput} onchange={sampleChosen}>
</div>
