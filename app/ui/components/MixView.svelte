<script lang="ts">
  /** The mixer: two channel strips, the headphones section and the crossfader. */
  import { useAmp } from "../../core/amp.svelte";
  import { CHANNELS } from "../../state/ui.svelte";
  import { drag, press } from "../actions";
  import { PHONES_ICON } from "../icons";
  import Knob from "./Knob.svelte";
  import Strip from "./Strip.svelte";
  import FxPanel from "./FxPanel.svelte";

  const amp = useAmp();
  const { ui, mixer, controls } = amp;
  const LIGHT = "#EDEDEA";

  const view = $derived.by(() => { void ui.v; return { x: mixer.xfader, split: mixer.phones.split, curve: mixer.xCurve }; });
  // The booth mic, for DJs in a room: OFF → ON → TALK OVER → OFF.
  const MIC_NEXT = { off: "on", on: "talk", talk: "off" } as const;
  const MIC_LABEL = { off: "OFF", on: "ON", talk: "TALK OVER" } as const;
  const mic = $derived.by(() => { void ui.v; const m = amp.session?.role === "dj" ? amp.session.mic : null; return m ? { mode: m.mode, level: m.level, error: m.error } : null; });
  let xW = $state(0);

  function xfader(fx: number): void {
    let v = fx * 2 - 1;
    if (Math.abs(v) < 0.04) v = 0;
    controls.xfader(v);
  }

  // While a finger is on a shared mixer control, this phone's touch is the newest: updates from the partner wait.
  const fingers = new Set<number>();
  function touch(e: PointerEvent): void {
    if ((e.target as HTMLElement).closest("[data-knob],[data-chfader],#xfader")) { fingers.add(e.pointerId); ui.mixerFingers = fingers.size; }
  }
  $effect(() => {
    const lift = (e: PointerEvent) => { fingers.delete(e.pointerId); ui.mixerFingers = fingers.size; };
    addEventListener("pointerup", lift, true);
    addEventListener("pointercancel", lift, true);
    return () => { removeEventListener("pointerup", lift, true); removeEventListener("pointercancel", lift, true); };
  });
</script>

<section id="mixView" class="mixview" onpointerdowncapture={touch}>
  <div class="strips">{#each CHANNELS as ch (ch)}<Strip {ch} />{/each}</div>
  <div class="xwrap">
    <div class="phones" role="group" aria-label="headphones">
      <span class="mono tiny muted plabel">{@html PHONES_ICON}PHONES</span>
      <div class="knobwrap"><Knob get={() => mixer.phones.mix} set={(v) => controls.phones("mix", v)} color={LIGHT} label="headphones: cue to master" data={{ phones: "mix" }} /><span class="mono tiny muted">CUE · MST</span></div>
      <div class="knobwrap"><Knob get={() => mixer.phones.level} set={(v) => controls.phones("level", v)} color={LIGHT} snap={false} fromMin label="headphones level" data={{ phones: "level" }} /><span class="mono tiny muted">LEVEL</span></div>
      {#if mic}<div class="knobwrap"><button type="button" class="mini split mic" class:on={mic.mode !== "off"} class:talk={mic.mode === "talk"} style:--lvl={mic.level} data-mic={mic.mode} aria-label="mic: {MIC_LABEL[mic.mode]}, tap for {MIC_LABEL[MIC_NEXT[mic.mode]]}" title={mic.error || "talk to the room: ON, or TALK OVER (the music dips while you speak)"} use:press={() => void amp.session?.mic?.setMode(MIC_NEXT[mic.mode])}>MIC</button><span class="mono tiny" class:muted={mic.mode === "off"} class:micerr={!!mic.error}>{mic.error ? "NO MIC" : MIC_LABEL[mic.mode]}</span></div>{/if}
      <div class="knobwrap"><button type="button" class="mini split" class:on={view.split} data-split aria-pressed={view.split} aria-label="mono split: cue left, master right" use:press={() => controls.split()}>SPLIT</button><span class="mono tiny muted">MONO</span></div>
    </div>
    <div class="row xrow"><span class="mono small a">A</span><span class="mono tiny muted">CROSSFADER</span>
      <span class="seg xcurve" role="group" aria-label="crossfader curve">
        {#each [[0, "FADE"], [0.5, "MID"], [1, "CUT"]] as [v, label] (label)}
          <button type="button" class="segb" class:on={Math.abs(view.curve - Number(v)) < 0.01} aria-pressed={Math.abs(view.curve - Number(v)) < 0.01} data-xcurve={label} title={label === "CUT" ? "sharp cut, for scratching" : label === "FADE" ? "smooth fade over the whole travel" : "a shorter fade"} use:press={() => controls.xCurve(Number(v))}>{label}</button>
        {/each}
      </span>
      <span class="mono small b">B</span></div>
    <div class="xfader" id="xfader" aria-label="crossfader" bind:clientWidth={xW} use:drag={xfader}><span class="track"></span><span class="zero"></span><span class="knob3" style:left="{12 + ((view.x + 1) / 2) * (xW - 24) - 13}px"></span></div>
  </div>
  <!-- One screen (a laptop) has the effects in their own place, between the decks' heads. -->
  {#if !ui.one}<FxPanel />{/if}
</section>
