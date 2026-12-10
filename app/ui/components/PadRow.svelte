<script lang="ts">
  /**
   * A row of four performance pads (app/deck/pads.ts): the top row sits where the
   * hot cues were, with the pad mode and SHIFT above it; the bottom row where the
   * loops were. SHIFT (held) clears a hot cue, stops or ejects a sample, or steps
   * the beat jump size. A PAD FX pad acts while it's held.
   */
  import { useAmp } from "../../core/amp.svelte";
  import { keyFor, type DeckKey } from "../../input/keymap";
  import { LOOP_BEATS, PAD_MODES, padLabel } from "../../deck/pads";
  import { HOT_COLORS } from "../../deck/engine";
  import { capture, hold, press } from "../actions";
  import type { Ch } from "../../mix/mixer";

  let { ch, row, pick }: { ch: Ch; row: 0 | 1; pick: (i: number) => void } = $props();
  const amp = useAmp();
  const { ui, controls, fx } = amp;

  const mode = $derived(ui.padMode[ch]);
  const modeInfo = $derived(PAD_MODES.find((m) => m.mode === mode)!);

  const pads = $derived.by(() => {
    void ui.v; void fx.v;
    const d = amp.decks[ch];
    return [0, 1, 2, 3].map((k) => {
      const i = row * 4 + k;
      const slot = fx.sampler.slots[i];
      const sample = mode === "sampler";
      // hot cues: this page's eight of sixteen, each with its colour, name and (a saved loop) ↻
      const h = i + 8 * ui.hotPage[ch], meta = mode === "hot" ? d.hotMeta[h] : null, at = mode === "hot" ? d.hotCues[h] : null;
      return {
        i,
        label: sample ? (amp.samples.status[i] || (slot ? slot.name : "+")) : mode === "hot" ? `${meta?.label || "ABCDEFGHIJKLMNOP"[h]}${meta?.end ? " ↻" : ""}` : padLabel(mode, i, ui.jumpScale[ch]),
        lit: controls.padLit(ch, i, mode),
        set: mode === "hot" && at != null,
        color: at != null ? meta?.color ?? HOT_COLORS[h % 8] : "",
        playing: sample && fx.sampler.isPlaying(i),
        empty: sample && !slot,
      };
    });
  });

  // Held: down, then up (or the finger slipping off).
  let down = -1;
  function padDown(e: PointerEvent, i: number, empty: boolean): void {
    if (empty && !ui.shift) return; // an empty sampler pad picks a sound, on click (a file picker needs a finished tap)
    e.preventDefault();
    capture(e.currentTarget as HTMLElement, e);
    down = i;
    controls.pad(ch, i, true, { shift: ui.shift });
  }
  function padUp(i: number): void {
    if (down !== i) return;
    down = -1;
    controls.pad(ch, i, false, { shift: ui.shift });
  }
  function padClick(e: MouseEvent, i: number, empty: boolean): void {
    if (empty) { pick(i); return; }
    if (e.detail === 0) { controls.pad(ch, i, true, {}); controls.pad(ch, i, false, {}); } // keyboard
  }

  const kbd = (i: number) => (mode === "hot" && i < 4 ? keyFor(ch, `h${i}` as DeckKey) : mode === "loop" && LOOP_BEATS[i] === 4 ? keyFor(ch, "loop") : undefined);
</script>

<div class={row === 0 ? "hotcues pads" : "loops pads"} data-mode={mode}>
  {#if row === 0}
    <div class="padbar">
      <button type="button" class="padmode mono" aria-expanded={ui.padMenu === ch} aria-label="pad mode: {modeInfo.name}" use:press={() => { ui.padMenu = ui.padMenu === ch ? null : ch; }}>{modeInfo.name} ▾</button>
      {#if mode === "hot"}
        <button type="button" class="padshift mono" data-hotpage aria-label="hot cues {ui.hotPage[ch] ? 'I to P' : 'A to H'}: show the other eight" use:press={() => { ui.hotPage[ch] = ui.hotPage[ch] ? 0 : 1; ui.bump(); }}>{ui.hotPage[ch] ? "I–P" : "A–H"}</button>
        <button type="button" class="padshift mono" class:on={ui.hotEdit[ch]} aria-pressed={ui.hotEdit[ch]} data-hotedit title="tap a hot cue to give it a colour and a name" use:press={() => { ui.hotEdit[ch] = !ui.hotEdit[ch]; if (!ui.hotEdit[ch]) ui.hotOpen = null; ui.bump(); }}>EDIT</button>
      {/if}
      <button type="button" class="padshift mono" data-shift class:on={ui.shift} aria-pressed={ui.shift} use:hold={{ down: () => { ui.shift = true; }, up: () => { ui.shift = false; } }}>SHIFT</button>
    </div>
  {:else}
    <span class="mono small muted">{modeInfo.short}</span>
  {/if}
  {#each pads as p (p.i)}
    <button type="button" class="{row === 0 ? 'hot' : 'loopbtn'} pad" class:set={p.set} class:on={p.lit && !p.set} class:playing={p.playing} class:empty={p.empty}
      style:--pc={p.color || null}
      data-pad={p.i} data-hot={mode === "hot" ? p.i : undefined} data-loop={mode === "loop" ? LOOP_BEATS[p.i] : undefined} data-kbd={kbd(p.i)}
      onpointerdown={(e) => padDown(e, p.i, p.empty)} onpointerup={() => padUp(p.i)} onpointercancel={() => padUp(p.i)} onlostpointercapture={() => padUp(p.i)}
      onclick={(e) => padClick(e, p.i, p.empty)}>{p.label}</button>
  {/each}
</div>
{#if row === 0 && ui.hotOpen?.ch === ch && mode === "hot"}
  {@const h = ui.hotOpen.i}
  {@const meta = amp.decks[ch].hotMeta[h]}
  <div class="hotedit" role="group" aria-label="hot cue {'ABCDEFGHIJKLMNOP'[h]}">
    <span class="mono small">{"ABCDEFGHIJKLMNOP"[h]}{meta?.end ? " ↻ loop" : ""}</span>
    <input class="mono" data-hotlabel maxlength="24" placeholder="name" value={meta?.label ?? ""} aria-label="name"
      onchange={(e) => controls.editHotCue(ch, h, { label: (e.currentTarget as HTMLInputElement).value })}>
    <span class="swatches">
      {#each HOT_COLORS as c (c)}
        <button type="button" class="swatch" class:on={(meta?.color ?? HOT_COLORS[h % 8]) === c} style:background={c} data-hotcolor={c} aria-label="colour {c}" use:press={() => controls.editHotCue(ch, h, { color: c })}></button>
      {/each}
    </span>
    <button type="button" class="mini" data-hotclear use:press={() => { controls.pad(ch, h % 8, true, { mode: "hot", shift: true }); ui.hotOpen = null; }}>CLEAR</button>
    <button type="button" class="mini" data-hotdone use:press={() => { ui.hotOpen = null; ui.bump(); }}>DONE</button>
  </div>
{/if}
{#if row === 0 && ui.padMenu === ch}
  <div class="padmenu" role="group" aria-label="pad mode">
    {#each PAD_MODES as m (m.mode)}
      <button type="button" class="mono" class:on={m.mode === mode} data-padmode={m.mode} use:press={() => { controls.setPadMode(ch, m.mode); ui.padMenu = null; }}>{m.name}</button>
    {/each}
  </div>
{/if}
