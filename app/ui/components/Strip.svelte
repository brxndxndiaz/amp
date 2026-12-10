<script lang="ts">
  /** A channel strip: EQ, filter, the headphone CUE, the level meter and the channel fader. */
  import { useAmp } from "../../core/amp.svelte";
  import { keyFor } from "../../input/keymap";
  import { drag, press } from "../actions";
  import { onFrame, shown } from "../frame";
  import { PALETTES, drawMeter } from "../../ui/draw";
  import { PHONES_ICON } from "../icons";
  import Knob from "./Knob.svelte";
  import { cfxName } from "../../fx/cfx";
  import type { ChannelState, Ch } from "../../mix/mixer";

  let { ch }: { ch: Ch } = $props();
  const amp = useAmp();
  const { ui, mixer, controls } = amp;
  const D = $derived(ch.toUpperCase());
  const KNOBS: [keyof ChannelState, string][] = [["hi", "HI"], ["mid", "MID"], ["low", "LOW"], ["filter", "FILTER"]];

  const view = $derived.by(() => {
    void ui.v;
    void amp.fx.v;
    return { cue: mixer.cue[ch], fader: mixer.state[ch].fader, onAir: mixer.onAir(ch), cfx: cfxName(amp.fx.cfx[ch].type) };
  });

  let faderH = $state(0);
  let meter: HTMLCanvasElement | undefined = $state();
  $effect(() => onFrame(() => { if (meter && shown(meter)) drawMeter(meter, mixer.level(ch), PALETTES[ch].accent); }));
</script>

<div class="strip {ch}">
  <span class="mono small deckname">DECK {D}</span>
  <div class="knobs">
    {#each KNOBS as [k, label] (k)}
      <div class="knobwrap"><Knob get={() => mixer.state[ch][k]} set={(v) => controls.mix(ch, k, v)} color={PALETTES[ch].accent} label="{label} {D}" data={{ ch, knob: k }} />
        {#if k === "filter"}
          <!-- Smart CFX: tap for the next colour effect; the knob plays it with the filter. -->
          <button type="button" class="cfxbtn mono tiny" data-cfx={ch} title="color fx: tap for the next one" use:press={() => controls.nextCfx(ch)}>{view.cfx}</button>
        {:else}<span class="mono tiny muted">{label}</span>{/if}
      </div>
    {/each}
  </div>
  <button type="button" class="pfl" class:on={view.cue} data-pfl={ch} data-kbd={keyFor(ch, "pfl")} aria-pressed={view.cue} aria-label="cue deck {D} in the headphones" use:press={() => controls.pfl(ch)}>{@html PHONES_ICON}CUE</button>
  <div class="chan">
    <canvas class="meter" data-meter={ch} bind:this={meter}></canvas>
    <div class="vfader" data-chfader={ch} aria-label="channel {D}" bind:clientHeight={faderH} use:drag={(_x, fy) => controls.mix(ch, "fader", 1 - fy)}><span class="track"></span><span class="knob2" style:top="{12 + (1 - view.fader) * (faderH - 24) - 11}px"></span></div>
  </div>
  <span class="mono tiny onair" class:on={view.onAir} data-onair={ch}>ON AIR</span>
</div>
