<script lang="ts">
  /**
   * Both decks' waveforms, zoomed to 8 beats, and the phase meter. The waveform is
   * touchable, as in rekordbox and on a CDJ's screen: a finger on a lane grabs that
   * deck's track. Paused, the track follows the finger (frame search); playing,
   * dragging nudges it through the deck's own jog. Over it float the room's
   * reactions and, for DJs, the chat like a stream overlay.
   */
  import { untrack } from "svelte";
  import { useAmp } from "../../core/amp.svelte";
  import { other } from "../../state/ui.svelte";
  import { phaseMs, beatPhase } from "../../deck/tempo";
  import { SECONDS_PER_TURN } from "../../deck/engine";
  import { capture } from "../actions";
  import { onFrame, dpr, shown } from "../frame";
  import { PALETTES, WAVE_ZOOMS, drawZoom } from "../../ui/draw";
  import type { ChatLine } from "../../room/session";
  import type { Ch } from "../../mix/mixer";

  const amp = useAmp();
  const { ui, decks, bay } = amp;

  /** The lanes, top to bottom: a phone has the deck you drive on top, wider screens A over B, like rekordbox. */
  const lanes = (): [Ch, number][] => (ui.layout === "phone" ? [[ui.cur, 0.56], [other(ui.cur), 0.44]] : [["a", 0.5], ["b", 0.5]]);

  // ---------- touch ----------
  let zoom: HTMLCanvasElement | undefined = $state();
  let grabbed: Ch | null = null, lastX = 0, lastT = 0;
  function down(e: PointerEvent): void {
    const r = zoom!.getBoundingClientRect();
    let y = (e.clientY - r.top) / r.height, pick: Ch | null = null;
    for (const [lc, w] of lanes()) { if (y < w) { pick = lc; break; } y -= w; }
    if (!pick || !amp.mine(pick)) return;
    if (ui.cur !== pick) ui.cur = pick;
    if (!bay.jogs[pick].down(true)) return;
    e.preventDefault();
    capture(zoom!, e);
    grabbed = pick; lastX = e.clientX; lastT = performance.now();
  }
  function move(e: PointerEvent): void {
    if (!grabbed) return;
    const d = decks[grabbed], lead = decks[lanes()[0][0]];
    const now = performance.now(), dt = Math.max(0.004, (now - lastT) / 1000);
    const beat = lead.grid ? 60 / lead.grid.bpm : 0.5;
    // Seconds of this deck's track across the whole width, as drawZoom lays it out.
    const span = ((ui.wave.beats * beat) / Math.max(0.5, lead.tempoRate)) * d.tempoRate;
    const seconds = (-(e.clientX - lastX) / zoom!.getBoundingClientRect().width) * span;
    lastX = e.clientX; lastT = now;
    bay.jogs[grabbed].move(seconds / SECONDS_PER_TURN, dt);
  }
  /** The wheel over the waveform zooms (both decks). */
  function wheel(e: WheelEvent): void {
    if (Math.abs(e.deltaY) < 4) return;
    e.preventDefault();
    stepZoom(e.deltaY > 0 ? 1 : -1);
  }
  function stepZoom(dir: number): void {
    const i = WAVE_ZOOMS.indexOf(ui.wave.beats as (typeof WAVE_ZOOMS)[number]);
    const j = Math.max(0, Math.min(WAVE_ZOOMS.length - 1, (i < 0 ? 1 : i) + dir));
    ui.setWave({ beats: WAVE_ZOOMS[j] });
  }
  const STYLES = [["3band", "3-BAND"], ["rgb", "RGB"], ["mono", "MONO"]] as const;
  // Not passive, so the page doesn't scroll while zooming.
  $effect(() => {
    const c = zoom;
    if (!c) return;
    c.addEventListener("wheel", wheel, { passive: false });
    return () => c.removeEventListener("wheel", wheel);
  });

  function release(): void {
    if (grabbed) { bay.jogs[grabbed].up(); grabbed = null; }
  }

  // ---------- drawing ----------
  let phase: HTMLCanvasElement | undefined = $state();
  let phaseText: HTMLElement | undefined = $state();

  /** The phase meter: the selected deck's mark in the middle, the other deck's mark offset by how far its beat is off. */
  function drawPhase(c: HTMLCanvasElement, txt: HTMLElement): void {
    const r = dpr();
    const w = Math.round(c.clientWidth * r), h = Math.round(c.clientHeight * r);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const g = c.getContext("2d")!;
    g.fillStyle = "#15151A";
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#3A3A44";
    g.fillRect(w / 2 - r / 2, 0, r, h);
    const cur = ui.cur, o = other(cur);
    const ms = phaseMs(decks[cur], decks[o]);
    if (ms === null) { txt.textContent = "—"; txt.style.color = ""; return; }
    // Full width = half a beat either way; markers 4 px wide.
    const beatMs = beatPhase(decks[cur])!.beatSec * 1000;
    const x = w / 2 + (ms / (beatMs / 2)) * (w / 2);
    g.fillStyle = PALETTES[cur].accent;
    g.fillRect(w / 2 - 2 * r, 2 * r, 4 * r, h - 4 * r);
    g.fillStyle = PALETTES[o].accent;
    g.fillRect(x - 2 * r, 2 * r, 4 * r, h - 4 * r);
    txt.textContent = `${o.toUpperCase()} ${ms >= 0 ? "+" : ""}${Math.round(ms)} ms`;
    txt.style.color = Math.abs(ms) < 10 ? "#EDEDEA" : PALETTES[o].accent;
  }

  $effect(() => onFrame(() => {
    if (!zoom || !shown(zoom)) return;
    const lane = (ch: Ch, weight: number) => {
      const t = bay.loaded[ch], d = decks[ch];
      return {
        deck: d, analysis: t?.analysis ?? t?.wave ?? null, palette: PALETTES[ch],
        label: `${ch.toUpperCase()}${ui.layout === "phone" && ch !== ui.cur && d.grid ? " · " + (d.grid.bpm * (1 + d.pitch / 100)).toFixed(1) : ""}`,
        status: (t?.status ?? "").toUpperCase(), weight,
      };
    };
    drawZoom(zoom, lanes().map(([ch, w]) => lane(ch, w)), ui.wave);
    if (phase && phaseText) drawPhase(phase, phaseText);
  }));

  // ---------- reactions ----------
  interface Floater { id: number; emoji: string; self: boolean; left: number; drift: number }
  let floaters = $state<Floater[]>([]);
  let lastFloat = 0, nextId = 0;
  $effect(() => amp.room.onReaction((emoji, self) => {
    // However big the crowd: at most a few at a time, a beat apart, so the DJ sees the mood without the noise.
    if (floaters.length >= 14 || (!self && performance.now() - lastFloat < 60)) return;
    lastFloat = performance.now();
    const f = { id: nextId++, emoji, self, left: 8 + Math.random() * 84, drift: Math.round((Math.random() - 0.5) * 60) };
    floaters.push(f);
    setTimeout(() => { floaters = floaters.filter((x) => x.id !== f.id); }, 2600);
  }));

  // ---------- DJs: the chat as an overlay; lines fade on their own, nothing to open or close ----------
  interface Overlay { line: ChatLine; gone: boolean }
  let overlay = $state<Overlay[]>([]);
  let seen = 0;
  $effect(() => {
    const n = amp.room.received;
    untrack(() => {
      if (amp.session?.role !== "dj") { seen = n; return; }
      const fresh = Math.min(6, n - seen);
      for (const line of fresh > 0 ? amp.room.chat.slice(-fresh) : []) {
        overlay.push({ line, gone: false });
        if (overlay.length > 6) overlay.shift();
        setTimeout(() => { const x = overlay.find((y) => y.line.key === line.key); if (x) x.gone = true; }, 12_000);
        setTimeout(() => { overlay = overlay.filter((y) => y.line.key !== line.key); }, 13_000);
      }
      seen = n;
    });
  });

  let sayInput: HTMLInputElement | undefined = $state();
  let say = $state("");
  $effect(() => { if (ui.djSay) sayInput?.focus(); });
  function closeSay(): void {
    ui.djSay = false;
    say = "";
    sayInput?.blur();
  }
  function send(e: SubmitEvent): void {
    e.preventDefault();
    const v = say.trim();
    if (v) amp.session?.say(v);
    closeSay();
  }
</script>

<section class="waves">
  <div class="floaters" id="floaters" aria-hidden="true">
    {#each floaters as f (f.id)}<span class="floater" class:self={f.self} style:left="{f.left}%" style:--drift="{f.drift}px">{f.emoji}</span>{/each}
  </div>
  <div class="chatoverlay" id="chatOverlay" aria-live="polite">
    {#each overlay as o (o.line.key)}<p class="ovline" class:dj={o.line.dj} class:self={o.line.self} class:gone={o.gone}><span class="who mono">{o.line.name}</span> {o.line.text}</p>{/each}
  </div>
  <form class="djsay" id="djSay" hidden={!ui.djSay} autocomplete="off" onsubmit={send}>
    <input id="djSayInput" maxlength="240" placeholder="say something to the room · ↵ send · esc close" aria-label="chat message" bind:this={sayInput} bind:value={say}
      onkeydown={(e) => { if (e.key === "Escape") { e.preventDefault(); closeSay(); } }} onblur={() => { if (!say) ui.djSay = false; }}>
  </form>
  <div class="waveopts mono" role="group" aria-label="waveform">
    <button type="button" class="wo" data-wavestyle aria-label="waveform colours: {STYLES.find((s) => s[0] === ui.wave.style)?.[1]}, tap for the next" onclick={() => { const i = STYLES.findIndex((s) => s[0] === ui.wave.style); ui.setWave({ style: STYLES[(i + 1) % STYLES.length][0] }); }}>{STYLES.find((s) => s[0] === ui.wave.style)?.[1]}</button>
    <button type="button" class="wo" data-zoomin aria-label="zoom in" disabled={ui.wave.beats <= WAVE_ZOOMS[0]} onclick={() => stepZoom(-1)}>+</button>
    <span class="wobeats" data-beats={ui.wave.beats}>{ui.wave.beats} BEATS</span>
    <button type="button" class="wo" data-zoomout aria-label="zoom out" disabled={ui.wave.beats >= WAVE_ZOOMS[WAVE_ZOOMS.length - 1]} onclick={() => stepZoom(1)}>−</button>
  </div>
  <canvas id="zoom" class="zoom" aria-label="both decks, zoomed to {ui.wave.beats} beats" bind:this={zoom} onpointerdown={down} onpointermove={move} onpointerup={release} onpointercancel={release} onlostpointercapture={release}></canvas>
  <div class="phase"><span class="mono small muted">PHASE</span><canvas id="phase" class="phasebar" bind:this={phase}></canvas><span id="phaseText" class="mono small muted" bind:this={phaseText}>—</span></div>
</section>
