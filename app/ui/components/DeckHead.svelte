<script lang="ts">
  /** A deck's head: who plays it, ON AIR, the track, BPM, key, tempo, MT, the grid tools and the whole-track waveform. */
  import { onDestroy } from "svelte";
  import { useAmp } from "../../core/amp.svelte";
  import { keyColor, shiftKey } from "../../library/track";
  import { capture, press } from "../actions";
  import { onFrame, dpr, shown } from "../frame";
  import { PALETTES, clock, drawOverview, overviewImage } from "../../ui/draw";
  import type { GridEdit } from "../../deck/grid-edit";
  import type { Ch } from "../../mix/mixer";

  let { ch }: { ch: Ch } = $props();
  let keyMenu = $state(false);
  const amp = useAmp();
  const { ui, controls, bay } = amp;
  const d = $derived(amp.decks[ch]);
  const D = $derived(ch.toUpperCase());

  const view = $derived.by(() => {
    void ui.v;
    const t = bay.loaded[ch], a = t?.analysis, s = amp.session;
    const key = t?.tagKey ?? a?.key.code ?? "";
    const air = amp.mixer.onAir(ch) && d.playing;
    return {
      title: ui.deckNote[ch] || (t ? t.name : "no track loaded"),
      hasTrack: !!t, note: !!ui.deckNote[ch],
      bpm: d.grid ? (d.grid.bpm * (1 + d.pitch / 100)).toFixed(1) : "---.-",
      key: key && d.keyShift ? `${shiftKey(key, d.keyShift) ?? key} ${d.keyShift > 0 ? "+" : "−"}${Math.abs(d.keyShift) % 1 ? Math.abs(d.keyShift).toFixed(1) : Math.abs(d.keyShift)}` : key, keyColor: keyColor(shiftKey(key, d.keyShift) ?? key) ?? "",
      shift: d.keyShift,
      pitch: `${d.pitch > 0 ? "+" : ""}${d.pitch.toFixed(1)}%`,
      range: d.tempoRange === 50 ? "WIDE" : `±${d.tempoRange}`, wide: d.tempoRange > 8,
      mt: d.masterTempo, air,
      gain: t && amp.mixer.autoGain[ch] ? `${amp.mixer.autoGain[ch] > 0 ? "+" : "−"}${Math.abs(amp.mixer.autoGain[ch]).toFixed(1)} dB` : "",
      gridOff: !d.grid || !amp.mine(ch),
      remote: !!s && !s.controls(ch),
      who: !s || s.role === "listen" ? "" : s.controls(ch) ? (ch === s.home ? " · YOU" : ` · YOU (DJ ${D} AWAY)`) : " · PARTNER",
    };
  });

  const GRID: { g: GridEdit; label: string; title?: string; fg?: boolean }[] = [
    { g: "left", label: "◀ GRID", title: "move the grid earlier (hold)" },
    { g: "right", label: "GRID ▶", title: "move the grid later (hold)" },
    { g: "auto", label: "AUTO", fg: true, title: "line the grid up with the kicks and transients of the whole track" },
    { g: "one", label: "SET 1 HERE", fg: true, title: "the beat at the playhead is the 1 of a bar" },
    { g: "slower", label: "BPM −", title: "BPM −0.01 (hold)" },
    { g: "faster", label: "BPM +", title: "BPM +0.01 (hold)" },
    { g: "half", label: "÷2" },
    { g: "double", label: "×2" },
    { g: "reset", label: "RESET", title: "back to amp's analysis" },
  ];
  const REPEATS: GridEdit[] = ["left", "right", "slower", "faster"];

  // Nudges and BPM steps repeat while held.
  let timer = 0;
  const stop = () => { clearInterval(timer); timer = 0; };
  function gridDown(e: PointerEvent, what: GridEdit): void {
    e.preventDefault();
    controls.editGrid(ch, what, e.shiftKey);
    if (REPEATS.includes(what)) { stop(); timer = window.setInterval(() => controls.editGrid(ch, what, e.shiftKey), 70); }
  }
  onDestroy(stop);

  // The whole track: tap to move while paused.
  let overview: HTMLCanvasElement | undefined = $state();
  let times: HTMLElement | undefined = $state();
  const seekAt = (e: PointerEvent) => { const r = overview!.getBoundingClientRect(); controls.seek(ch, (e.clientX - r.left) / r.width); };
  function overviewDown(e: PointerEvent): void {
    if (d.playing || !controls.plays(ch)) return;
    e.preventDefault();
    capture(overview!, e);
    seekAt(e);
  }

  $effect(() => onFrame(() => {
    if (times) times.textContent = d.buf ? `${clock(d.position())}  -${clock(Math.max(0, d.duration - d.position()))}` : "--:--  --:--";
    const ov = overview;
    if (!ov || !shown(ov)) return;
    const t = bay.loaded[ch];
    const a = t?.analysis ?? t?.wave ?? null;
    const w = Math.round(ov.clientWidth * dpr());
    if (a && d.duration && (!bay.overviews[ch] || Math.abs(bay.overviews[ch]!.dim.width - w) > w * 0.2)) {
      bay.overviews[ch] = overviewImage(a, d.duration, w, Math.round(ov.clientHeight * dpr()), PALETTES[ch]);
    }
    drawOverview(ov, d, bay.overviews[ch], PALETTES[ch].accent);
  }));
</script>

<!-- Touching a deck makes it the one SYNC, the phase meter and LOAD refer to. -->
<div class="part head" class:remote={view.remote} data-ch={ch} onpointerdowncapture={() => { if (ui.cur !== ch) ui.cur = ch; }}>
  <div class="headtop"><span class="mono small deckname">DECK {D}<span class="who" data-who>{view.who}</span></span><span class="lamp mono small" class:on={view.air} data-lamp>{view.air ? "● ON AIR" : "○ OFF AIR"}</span></div>
  <div class="trackrow">
    <div class="trackinfo"><div class="title" class:muted={!view.hasTrack && !view.note} class:note={view.note} data-title>{view.title}</div><div class="mono small muted" data-times bind:this={times}>--:--  --:--</div></div>
    <div class="bpmbox"><div class="bpm" data-bpm>{view.bpm}</div><div class="mono small muted"><button type="button" class="keybtn fg" data-key style:color={view.keyColor} aria-expanded={keyMenu} title="key: match the other deck, or move it" use:press={() => { keyMenu = !keyMenu; }}>{view.key || "--"}</button>  <span data-pitch>{view.pitch}</span>{#if view.gain}  <span data-gain title="automatic gain: every track plays at the same loudness">{view.gain}</span>{/if}  <button type="button" class="rangebtn" class:wide={view.wide} data-range title="tempo range" use:press={() => controls.cycleRange(ch)}>{view.range}</button> <button type="button" class="mtbtn" class:on={view.mt} data-mt aria-pressed={view.mt} title="master tempo: change tempo without changing the key" use:press={() => controls.toggleMasterTempo(ch)}>MT</button> <button type="button" class="mtbtn gridbtn" class:on={ui.gridOpen[ch]} data-gridedit aria-pressed={ui.gridOpen[ch]} title="fix the beat grid" use:press={() => { ui.gridOpen[ch] = !ui.gridOpen[ch]; }}>GRID</button></div>
    {#if keyMenu}
      <div class="keymenu" role="group" aria-label="deck {D} key">
        <button type="button" class="mini" data-keysync title="key sync: onto the other deck's key (or its relative), the smallest move" use:press={() => { controls.keySync(ch); keyMenu = false; }}>SYNC</button>
        <button type="button" class="mini" data-keyshift="-1" aria-label="down a semitone" use:press={() => controls.keyShift(ch, view.shift - 1)}>−1</button>
        <button type="button" class="mini" data-keynudge="-10" aria-label="down 10 cents" use:press={() => controls.keyNudge(ch, -10)}>−10¢</button>
        <button type="button" class="mini" data-keynudge="10" aria-label="up 10 cents" use:press={() => controls.keyNudge(ch, 10)}>+10¢</button>
        <button type="button" class="mini" data-keyshift="1" aria-label="up a semitone" use:press={() => controls.keyShift(ch, view.shift + 1)}>+1</button>
        <button type="button" class="mini" data-keyreset aria-label="the track's own key" use:press={() => controls.keyShift(ch, 0)}>0</button>
      </div>
    {/if}</div>
  </div>
  <canvas class="overview" data-overview aria-label="deck {D} whole track; tap to move while paused" bind:this={overview} onpointerdown={overviewDown} onpointermove={(e) => { if (overview?.hasPointerCapture(e.pointerId)) seekAt(e); }}></canvas>
  <div class="gridbar" class:off={view.gridOff} data-gridbar hidden={!ui.gridOpen[ch]}>
    {#each GRID as b (b.g)}
      <button type="button" class="gb" class:fg={b.fg} data-g={b.g} title={b.title} onpointerdown={(e) => gridDown(e, b.g)} onpointerup={stop} onpointerleave={stop} onpointercancel={stop}>{b.label}</button>
    {/each}
    <span class="mono tiny muted gridhint">pause on a kick that starts a bar, then SET 1 HERE. the grid stays put around the playhead.</span>
  </div>
</div>
