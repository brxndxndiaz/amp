<script lang="ts">
  /**
   * BEAT FX, as on a DJM: the effect (SELECT), its beat fraction (BEAT ◀ ▶), which
   * channel it's on (CH SELECT: A, B or the master), LEVEL/DEPTH, CUE (in your headphones first) and ON. The beat
   * it follows is shown beside it. And the sampler's volume.
   */
  import { useAmp } from "../../core/amp.svelte";
  import { EFFECTS, amountLabel } from "../../fx/effects";
  import { press } from "../actions";
  import Knob from "./Knob.svelte";
  import type { FxTarget } from "../../fx/rack.svelte";

  const amp = useAmp();
  const { ui, fx, controls } = amp;
  const TARGETS: [FxTarget, string][] = [["a", "A"], ["b", "B"], ["master", "MST"]];
  let menu = $state(false);

  const view = $derived.by(() => {
    void fx.v; void ui.v;
    const b = fx.beat;
    const bpm = fx.bpm();
    return { name: EFFECTS.find((e) => e.type === b.type)!.name, type: b.type, beats: amountLabel(b.type, b.beats), on: b.on, cue: b.cue, target: fx.beatTarget, bpm: bpm ? bpm.toFixed(1) : "---.-" };
  });
</script>

<section class="fxpanel" aria-label="beat fx">
  <div class="fxrow">
    <span class="mono tiny muted fxlabel">BEAT FX</span>
    <div class="fxsel">
      <button type="button" class="mini" aria-label="previous effect" use:press={() => controls.fxNext(-1)}>◀</button>
      <button type="button" class="fxname mono" data-fx={view.type} aria-expanded={menu} use:press={() => { menu = !menu; }}>{view.name}</button>
      <button type="button" class="mini" aria-label="next effect" use:press={() => controls.fxNext(1)}>▶</button>
    </div>
    <div class="fxsel beats">
      <button type="button" class="mini" aria-label="shorter" use:press={() => controls.fxBeats(-1)}>◀</button>
      <span class="mono fxbeats" data-fxbeats>{view.beats}</span>
      <button type="button" class="mini" aria-label="longer" use:press={() => controls.fxBeats(1)}>▶</button>
    </div>
    <span class="mono tiny muted fxbpm" title="the tempo the effect follows">{view.bpm}</span>
  </div>
  <div class="fxrow">
    <div class="seg fxch" role="group" aria-label="which channel">
      {#each TARGETS as [t, label] (t)}
        <button type="button" class="segb {t}" class:on={view.target === t} aria-pressed={view.target === t} data-fxch={t} use:press={() => controls.fxTarget(t)}>{label}</button>
      {/each}
    </div>
    <div class="knobwrap"><Knob get={() => fx.beat.level * 2 - 1} set={(v) => controls.fxLevel((v + 1) / 2)} color="#EDEDEA" snap={false} fromMin label="beat fx level and depth" data={{ fx: "level" }} /><span class="mono tiny muted">LEVEL</span></div>
    <button type="button" class="fxon fxcue mono" class:on={view.cue} aria-pressed={view.cue} data-fxcue title="hear the effect in your headphones first (with ON off, the room doesn't hear it)" use:press={() => controls.fxCue()}>CUE</button>
    <button type="button" class="fxon mono" class:on={view.on} aria-pressed={view.on} data-fxon use:press={() => controls.fxOn()}>ON</button>
    <div class="knobwrap"><Knob get={() => fx.sampler.volume * 2 - 1} set={(v) => controls.samplerVolume((v + 1) / 2)} color="#EDEDEA" snap={false} fromMin label="sampler volume" data={{ fx: "sampler" }} /><span class="mono tiny muted">SMPL</span></div>
  </div>
  {#if menu}
    <div class="fxmenu" role="group" aria-label="effect">
      {#each EFFECTS as e (e.type)}
        <button type="button" class="mono" class:on={e.type === view.type} data-fxpick={e.type} use:press={() => { controls.fxSelect(e.type); menu = false; }}>{e.name}</button>
      {/each}
    </div>
  {/if}
</section>
