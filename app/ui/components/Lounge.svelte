<script lang="ts">
  /**
   * The amp lounge, for listeners: the room in 3D (app/lounge/), following the mix this phone plays 1.5 s behind
   * the DJs. The DJ at the booth moves with what the DJs actually do and wears the look the DJ picked; the crowd is
   * the room's listeners, and reactions sent in the room show in it. Nothing here touches the mix. Without WebGL,
   * or while it loads, the plain waveforms stay in its place.
   */
  import { onMount } from "svelte";
  import { useAmp } from "../../core/amp.svelte";
  import { CHANNELS } from "../../state/ui.svelte";
  import type { Ch } from "../../mix/mixer";

  const amp = useAmp();
  const { bay, decks, room, fx, ui } = amp;

  let canvas: HTMLCanvasElement | undefined = $state();
  /** "loading", "on", or "off" (no WebGL here: the waveforms stay). */
  let shown = $state<"loading" | "on" | "off">("loading");
  let club = $state(loadClub());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let lounge: any = null;
  /** Reactions floating over the room (phones, where there is no audience to show them). */
  let floats = $state<{ id: number; e: string; x: number; self: boolean }[]>([]);
  let floatN = 0;

  function loadClub(): boolean {
    try { return localStorage.getItem("amp.lounge.club") === "1"; } catch { return false; }
  }
  function setClub(on: boolean): void {
    club = on;
    lounge?.setClub(on);
    try { localStorage.setItem("amp.lounge.club", on ? "1" : "0"); } catch { /* storage off */ }
  }

  /** Reactions as the crowd does them. */
  const MOVES: Record<string, string> = { "🙌": "hands", "😮": "hands", "🎉": "jump", "🔥": "jump", "❤️": "clap" };
  /** BEAT FX and PAD FX as the booth's three effect buttons. */
  const FX_AS: Record<string, string> = {
    echo: "echo", delay: "echo", pingpong: "echo", reverb: "echo",
    filter: "sweep", reso: "sweep", flanger: "sweep", phaser: "sweep", autopan: "sweep", pitch: "sweep", brake: "sweep",
    roll: "roll", trans: "roll", glitch: "roll", crush: "roll", dist: "roll",
  };

  function webgl(): boolean {
    try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") ?? c.getContext("webgl")); } catch { return false; }
  }

  onMount(() => {
    let stopped = false;
    // Each deck as the lounge reads it: the deck this phone plays, its channel on the mixer, and the lounge's own
    // reading of the track (bars, intensity, drops) on amp's beat grid.
    const look = (ch: Ch) => ({ ch, an: null as unknown, name: "", key: "" });
    const per = { a: look("a"), b: look("b") };
    const adapters = CHANNELS.map((ch) => {
      const d = decks[ch], s = per[ch];
      return {
        ch,
        get an() { return s.an; },
        get name() { return s.name; },
        get buf() { return d.buf; },
        get playing() { return d.playing; },
        get rate() { return d.tempoRate; },
        get filter() { return amp.mixer?.state[ch].filter ?? 0; },
        heard: () => d.displayPosition(),
        audible: () => (d.playing && amp.mixer ? Math.min(1, amp.mixer.audible(ch)) * (1 - Math.min(1, Math.abs(amp.mixer.state[ch].filter)) * 0.75) : 0),
        bpmNow() { const a = s.an as { bpm: number } | null; return a ? a.bpm * d.tempoRate : 0; },
        grid(t = d.displayPosition()) {
          const a = s.an as { bpm: number; first: number; downbeat: number }, beat = 60 / a.bpm, x = (t - a.first) / beat, k = Math.floor(x);
          return { phase: x - k, beat: k, barBeat: (((k - a.downbeat) % 4) + 4) % 4, bar: Math.floor((k - a.downbeat) / 4) };
        },
        trackId: () => bay.loaded[ch]?.id ?? "",
      };
    });

    // A track arrives on a deck: read it once it's whole.
    const reading = new Set<Ch>();
    const check = setInterval(() => {
      for (const ch of CHANNELS) {
        const t = bay.loaded[ch], d = decks[ch], s = per[ch], key = t ? `${t.id}|${d.grid?.bpm ?? 0}|${d.grid?.first ?? 0}` : "";
        if (key === s.key) continue;
        if (!t || !d.buf) { s.key = ""; s.an = null; s.name = ""; continue; }
        if (d.partial || reading.has(ch)) continue;
        reading.add(ch);
        const buf = d.buf, grid = d.grid;
        void import("../../lounge/analyse").then(({ analyse }) => analyse(buf, grid)).then((an) => {
          if (!stopped && bay.loaded[ch] === t) { s.an = an; s.name = t.name; s.key = key; }
        }).catch(() => { s.key = key; }).finally(() => reading.delete(ch));
      }
    }, 500);

    const host = {
      decks: adapters,
      xfader: () => amp.mixer?.xfader ?? 0,
      listeners: () => amp.session?.listeners ?? 0,
      /** The DJs at the booth: one, or two back to back (each with their deck and their look). */
      djs: () => (amp.session?.peers ?? []).map((p) => ({ id: p.clientId, home: p.home, look: p.look ?? {} })),
      /** Which DJ the mixer state heard now came from. */
      mixBy: () => amp.session?.mixBy ?? "",
      fx: () => {
        const on = new Set<string>();
        if (fx.beat.on) { on.add(FX_AS[fx.beat.type]); fx.links.forEach((u, k) => { if (fx.linked[k]) on.add(FX_AS[u.type]); }); }
        for (const ch of CHANNELS) if (fx.pad[ch].on) on.add(FX_AS[fx.pad[ch].type]);
        on.delete(undefined as unknown as string);
        return [...on];
      },
    };

    const offReact = room.onReaction((e, self) => {
      if (!lounge) return;
      if (lounge.audience) { lounge.react(MOVES[e] ?? "hands", self); return; }
      // no audience on phones: the reaction floats up over the room for a moment
      const id = ++floatN;
      floats = [...floats.slice(-5), { id, e, x: 12 + Math.random() * 70, self }];
      setTimeout(() => { floats = floats.filter((f) => f.id !== id); }, 1800);
    });

    void (async () => {
      if (!webgl() || !canvas) { shown = "off"; return; }
      try {
        const { mountLounge } = await import("../../lounge/view");
        if (stopped) return;
        lounge = mountLounge(canvas, host);
        lounge.setClub(club);
        shown = "on";
        (window as unknown as { __lounge?: unknown }).__lounge = lounge;
      } catch (e) {
        console.warn("amp lounge", e);
        shown = "off";
      }
    })();

    return () => { stopped = true; clearInterval(check); offReact(); lounge?.destroy(); lounge = null; };
  });

  $effect(() => { ui.loungeOn = shown === "on"; });
</script>

<section class="lounge" data-lounge={shown} aria-label="the room: the DJ at the booth and the crowd, following the mix">
  <canvas bind:this={canvas} class="loungecanvas"></canvas>
  {#if shown === "on"}
    {#each floats as f (f.id)}<span class="loungefloat" class:self={f.self} style:left="{f.x}%" aria-hidden="true">{f.e}</span>{/each}
    <div class="loungelights mono" role="group" aria-label="lights">
      <button type="button" class="chip mono" class:on={!club} aria-pressed={!club} data-lights="calm" onclick={() => setClub(false)}>calm lights</button>
      <button type="button" class="chip mono" class:on={club} aria-pressed={club} data-lights="club" title="flashes on drops, at most 3 a second" onclick={() => setClub(true)}>club lights</button>
    </div>
  {:else if shown === "loading"}
    <span class="mono tiny muted loungeload">opening the lounge…</span>
  {/if}
</section>
