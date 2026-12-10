<script lang="ts">
  /** A knob on a canvas: drag up to turn right, down to turn left. */
  import { dial } from "../actions";
  import { onFrame, shown } from "../frame";
  import { drawKnob } from "../../ui/draw";

  let { get, set, color, snap = true, fromMin = false, label, data = {} }: {
    get: () => number;
    set: (v: number) => void;
    color: string;
    /** Centre knobs snap to the middle. */
    snap?: boolean;
    /** Drawn from the bottom (a level), not from the middle. */
    fromMin?: boolean;
    label: string;
    /** data-* attributes the tests and styles find it by. */
    data?: Record<string, string>;
  } = $props();

  let c: HTMLCanvasElement | undefined = $state();
  $effect(() => onFrame(() => { if (c && shown(c)) drawKnob(c, get(), color, fromMin); }));
</script>

<canvas class="knob" aria-label={label} bind:this={c} use:dial={{ get, set, snap }} {...Object.fromEntries(Object.entries(data).map(([k, v]) => [`data-${k}`, v]))}></canvas>
