<script lang="ts">
  /** A deck's controls: hot cues, CUE and PLAY, the jog, VINYL, SYNC, GLIDE, the tempo fader and loops. */
  import { useAmp } from "../../core/amp.svelte";
  import { keyFor } from "../../input/keymap";
  import { drag, hold, press } from "../actions";
  import Jog from "./Jog.svelte";
  import type { Ch } from "../../mix/mixer";

  let { ch }: { ch: Ch } = $props();
  const amp = useAmp();
  const { ui, controls } = amp;
  const d = $derived(amp.decks[ch]);
  const D = $derived(ch.toUpperCase());
  const HOT = ["A", "B", "C", "D"];
  const LOOPS = [1, 2, 4, 8];

  const view = $derived.by(() => {
    void ui.v;
    const s = amp.session;
    return {
      playing: d.playing,
      hot: d.hotCues.map((h) => h !== null),
      loop: d.loop?.beats ?? 0,
      vinyl: amp.bay.jogs[ch].mode === "vinyl",
      pitchAt: (d.pitch / d.tempoRange + 1) / 2,
      remote: !!s && !s.controls(ch),
    };
  });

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
  <div class="hotcues">
    {#each HOT as l, i (l)}
      <button type="button" class="hot" class:set={view.hot[i]} data-hot={i} data-kbd={keyFor(ch, `h${i}` as "h0")} use:press={() => controls.hot(ch, i)}>{l}</button>
    {/each}
  </div>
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
  <div class="loops"><span class="mono small muted">LOOP</span>{#each LOOPS as b (b)}<button type="button" class="loopbtn" class:on={view.loop === b} data-loop={b} data-kbd={b === 4 ? keyFor(ch, "loop") : undefined} use:press={() => controls.loop(ch, b)}>{b}</button>{/each}</div>
</div>
