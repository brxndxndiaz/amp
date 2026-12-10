<script lang="ts">
  /**
   * The jog wheel on screen, as on a CDJ (app/deck/jog.ts): the inner part is the
   * platter top (scratch in VINYL mode), the outer ring nudges.
   */
  import { useAmp } from "../../core/amp.svelte";
  import { capture } from "../actions";
  import { onFrame, shown } from "../frame";
  import { PALETTES, drawJog } from "../../ui/draw";
  import type { Ch } from "../../mix/mixer";

  /** Inner part of the wheel that counts as the platter top in VINYL mode. */
  const TOP = 0.6;

  let { ch }: { ch: Ch } = $props();
  const amp = useAmp();
  const jog = $derived(amp.bay.jogs[ch]);
  const d = $derived(amp.decks[ch]);
  let c: HTMLCanvasElement | undefined = $state();
  let lastAngle = 0, lastT = 0, active = false;

  const angleOf = (e: PointerEvent) => {
    const r = c!.getBoundingClientRect();
    return Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2)));
  };

  function down(e: PointerEvent): void {
    if (!amp.controls.plays(ch)) return;
    const r = c!.getBoundingClientRect();
    const radius = Math.min(r.width, r.height) / 2;
    const onTop = Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) < radius * TOP;
    if (!jog.down(onTop)) return;
    e.preventDefault();
    capture(c!, e);
    active = true;
    lastAngle = angleOf(e);
    lastT = performance.now();
  }

  function move(e: PointerEvent): void {
    if (!active) return;
    const a = angleOf(e), now = performance.now();
    let da = a - lastAngle;
    if (da > Math.PI) da -= 2 * Math.PI;
    if (da < -Math.PI) da += 2 * Math.PI;
    const dt = Math.max(0.004, (now - lastT) / 1000);
    lastAngle = a; lastT = now;
    jog.move(da / (2 * Math.PI), dt);
  }

  function release(): void {
    if (!active) return;
    active = false;
    jog.up();
  }

  $effect(() => onFrame(() => { if (c && shown(c)) drawJog(c, d, jog.touch, PALETTES[ch].accent, jog.mode, TOP); }));
</script>

<canvas class="jog" data-jog aria-label="deck {ch.toUpperCase()} jog wheel: top to scratch, ring to nudge" bind:this={c}
  onpointerdown={down} onpointermove={move} onpointerup={release} onpointercancel={release} onlostpointercapture={release}></canvas>
