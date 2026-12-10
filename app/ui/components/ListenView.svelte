<script lang="ts">
  /** A listener's page: live status, what's on air now (both while they cross), and what's next. */
  import { useAmp } from "../../core/amp.svelte";
  import { CHANNELS } from "../../state/ui.svelte";
  import { LISTEN_DELAY } from "../../room/session";
  import Lounge from "./Lounge.svelte";

  const amp = useAmp();
  const { ui, bay, mixer, decks, room } = amp;
  const split = (n: string) => { const i = n.indexOf(" - "); return i > 0 ? { artist: n.slice(0, i), title: n.slice(i + 3) } : { artist: "", title: n }; };

  let now = $state({ title: "waiting for the first track", artist: "", next: "" });
  let lastOnAir = "";

  // Listeners: what's on air, read a few times a second.
  $effect(() => {
    if (amp.session?.role !== "listen") return;
    const timer = setInterval(() => {
      const playing = CHANNELS.filter((ch) => bay.loaded[ch] && decks[ch].playing);
      const heard = playing.filter((ch) => mixer.onAir(ch));
      const on = heard.length ? heard : playing;
      const off = CHANNELS.find((ch) => bay.loaded[ch] && !on.includes(ch));
      const names = on.map((ch) => bay.loaded[ch]!.name);
      const l = names.map(split);
      now = {
        title: names.length ? l.map((x) => x.title).join("  ×  ") : "waiting for the first track",
        artist: l.map((x) => x.artist).filter(Boolean).join("  ×  "),
        next: off ? `UP NEXT · ${bay.loaded[off]!.name}` : "",
      };
      const key = names.join(" × ");
      if (key && key !== lastOnAir) {
        room.heard(names);
        lastOnAir = key;
        // The lock screen and Control Center show it too.
        if ("mediaSession" in navigator) {
          const last = split(names[names.length - 1]);
          try { navigator.mediaSession.metadata = new MediaMetadata({ title: last.title, artist: last.artist || "live on amp", album: "amp · live" }); } catch { /* not supported */ }
        }
      }
    }, 400);
    return () => clearInterval(timer);
  });

  const status = $derived.by(() => {
    void ui.v;
    const s = amp.session;
    if (!s || s.role !== "listen") return "connecting…";
    const state = s.status === "live" ? "" : s.status === "connecting" ? "connecting…" : s.status === "offline" ? "offline" : "reconnecting…";
    const djs = s.peers.length;
    return state || (djs ? `LIVE · ${djs === 2 ? "back to back" : "1 DJ"} · ${s.listeners + 1} listening` : "waiting for the DJs");
  });
  // The DJ talking, while it's heard here.
  const talking = $derived.by(() => { void amp.ui.v; return !!amp.session?.mic?.someoneTalking(); });
</script>

{#if amp.session?.role === "listen"}<Lounge />{/if}
<section class="listenview" id="listenView">
  <div class="livebig mono"><span class="dot"></span><span id="listenStatus">{status}</span></div>
  <div class="nowplaying">
    <span class="mono tiny muted">NOW PLAYING</span>
    <div class="nptitle" id="npTitle">{now.title}</div>
    <div class="npartist muted" id="npArtist">{now.artist}</div>
    <div class="mono small muted" id="npNext">{now.next}</div>
  </div>
  {#if talking}<div class="mono small onmic" data-onmic>● THE DJ IS ON THE MIC</div>{/if}
  <p class="muted small" id="listenNote">you hear the room {LISTEN_DELAY / 1000} s behind the DJs, in step with everyone else listening.</p>
</section>
